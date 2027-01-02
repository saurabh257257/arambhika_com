// The Battery Planner. A battery has parts; a part has one or more options (materials) with the share of customers who take
// each; an option has a general item and sometimes a premium one. Items, stock and bills are copied from Zoho Books; batteries,
// purchasers' quotes and item notes are added through Claude. Packs, lot sizes, orders and spare stock are calculated, not stored.
'use strict';

const TABLES = `
  CREATE TABLE IF NOT EXISTS pl_items (
    id INTEGER PRIMARY KEY, zoho_item_id TEXT UNIQUE, sku TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, unit TEXT NOT NULL DEFAULT 'pcs', stock REAL NOT NULL DEFAULT 0,
    rate REAL NOT NULL DEFAULT 0, hsn TEXT NOT NULL DEFAULT '', gst REAL, zoho_moq REAL, sale_moq REAL, synced_at TEXT
  );
  CREATE TABLE IF NOT EXISTS pl_purchasers (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, phone TEXT NOT NULL DEFAULT '', zoho_vendor_id TEXT, benchmark INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS pl_purchases (line_id TEXT PRIMARY KEY, bill_id TEXT NOT NULL, bill_number TEXT, purchaser_id INTEGER NOT NULL, item_id INTEGER NOT NULL, date TEXT, qty REAL NOT NULL, price REAL NOT NULL);
  CREATE TABLE IF NOT EXISTS pl_quotes (purchaser_id INTEGER NOT NULL, item_id INTEGER NOT NULL, price REAL NOT NULL, buy_moq REAL NOT NULL DEFAULT 0, lead_days INTEGER, quoted_on TEXT NOT NULL, by_name TEXT NOT NULL, PRIMARY KEY (purchaser_id, item_id));
  CREATE TABLE IF NOT EXISTS pl_batteries (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, collection_id TEXT NOT NULL DEFAULT '', collection_name TEXT NOT NULL DEFAULT '', target INTEGER NOT NULL DEFAULT 0, premium_pct REAL NOT NULL DEFAULT 0, by_name TEXT NOT NULL, at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS pl_parts (id INTEGER PRIMARY KEY, battery_id INTEGER NOT NULL REFERENCES pl_batteries(id) ON DELETE CASCADE, name TEXT NOT NULL COLLATE NOCASE, qty REAL NOT NULL, unit TEXT NOT NULL, UNIQUE (battery_id, name));
  CREATE TABLE IF NOT EXISTS pl_options (id INTEGER PRIMARY KEY, part_id INTEGER NOT NULL REFERENCES pl_parts(id) ON DELETE CASCADE, material TEXT NOT NULL DEFAULT '', share REAL NOT NULL);
  CREATE TABLE IF NOT EXISTS pl_slots (option_id INTEGER NOT NULL REFERENCES pl_options(id) ON DELETE CASCADE, grade TEXT NOT NULL, item_id INTEGER REFERENCES pl_items(id), PRIMARY KEY (option_id, grade));
  CREATE TABLE IF NOT EXISTS pl_bills (bill_id TEXT PRIMARY KEY, modified TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS pl_details (item_id INTEGER NOT NULL, key TEXT NOT NULL COLLATE NOCASE, value TEXT NOT NULL, PRIMARY KEY (item_id, key));
`;

const clean = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const now = () => new Date().toISOString();
const plain = (r) => (r ? { ...r } : r);
const whole = (unit) => !/^(kg|kgs|g|gm|m|mtr|meter|metre|ltr|l)$/i.test(unit);
const up = (n, unit) => (whole(unit) ? Math.ceil(n - 1e-6) : Math.ceil(n * 100 - 1e-6) / 100);
const down = (n, unit) => (whole(unit) ? Math.floor(n + 1e-6) : Math.floor(n * 100 + 1e-6) / 100);
const round2 = (n) => Math.round(n * 100) / 100;

function createPlanner(repo) {
  const db = repo.db;
  db.exec(TABLES);
  const batteryCols = db.prepare('PRAGMA table_info(pl_batteries)').all().map((c) => c.name);
  if (!batteryCols.includes('active')) db.exec('ALTER TABLE pl_batteries ADD COLUMN active INTEGER NOT NULL DEFAULT 1');
  if (!batteryCols.includes('position')) db.exec('ALTER TABLE pl_batteries ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
  if (!db.prepare('PRAGMA table_info(pl_parts)').all().some((c) => c.name === 'tracked')) db.exec('ALTER TABLE pl_parts ADD COLUMN tracked INTEGER NOT NULL DEFAULT 1');
  db.exec('CREATE TABLE IF NOT EXISTS pl_categories (sku TEXT PRIMARY KEY COLLATE NOCASE, name TEXT NOT NULL, parent TEXT NOT NULL DEFAULT \'\', rank INTEGER NOT NULL)');
  const itemCols = db.prepare('PRAGMA table_info(pl_items)').all().map((c) => c.name);
  if (!db.prepare('PRAGMA table_info(pl_quotes)').all().some((c) => c.name === 'pieces')) db.exec("ALTER TABLE pl_quotes ADD COLUMN unit TEXT NOT NULL DEFAULT ''; ALTER TABLE pl_quotes ADD COLUMN pieces REAL NOT NULL DEFAULT 1");
  if (!itemCols.includes('min_order')) db.exec('ALTER TABLE pl_items ADD COLUMN min_order REAL');
  if (!itemCols.includes('cost')) db.exec('ALTER TABLE pl_items ADD COLUMN cost REAL');
  if (!batteryCols.includes('info')) db.exec('ALTER TABLE pl_batteries ADD COLUMN info TEXT NOT NULL DEFAULT \'\'');
  db.exec('CREATE TABLE IF NOT EXISTS pl_collections (id TEXT PRIMARY KEY, name TEXT NOT NULL, rank INTEGER NOT NULL)');
  const get = (sql, ...a) => plain(db.prepare(sql).get(...a));
  const all = (sql, ...a) => db.prepare(sql).all(...a).map(plain);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const tx = (fn) => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

  // ---------- from Zoho ----------
  function upsertItem(z) {
    const id = String(z.item_id || ''); if (!id) return;
    const moq = num(z.cf_sale_moq ?? z.cf_moq ?? z.cf_minimum_sale_qty);
    const v = [clean(z.sku, 60), clean(z.name, 200), clean(z.unit, 20) || 'pcs', num(z.stock_on_hand) || 0, num(z.rate) || 0, clean(z.hsn_or_sac, 20), num(z.tax_percentage), moq, now()];
    if (get('SELECT id FROM pl_items WHERE zoho_item_id = ?', id)) run('UPDATE pl_items SET sku = ?, name = ?, unit = ?, stock = ?, rate = ?, hsn = ?, gst = ?, zoho_moq = ?, synced_at = ? WHERE zoho_item_id = ?', ...v, id);
    else run('INSERT INTO pl_items (sku, name, unit, stock, rate, hsn, gst, zoho_moq, synced_at, zoho_item_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ...v, id);
  }
  // Zoho gives the minimum order quantity only when one item is opened, so it is read for the items that parts use
  const linkedItems = () => all('SELECT DISTINCT i.zoho_item_id AS id FROM pl_slots s JOIN pl_items i ON i.id = s.item_id').map((r) => r.id);
  function saveItemFull(z) {
    run('UPDATE pl_items SET min_order = ?, cost = ? WHERE zoho_item_id = ?', num(z.minimum_order_quantity) || null, num(z.purchase_rate) || null, String(z.item_id));
  }
  // "ARB" means the benchmark, however Zoho spells the company's full name
  const namedPurchaser = (name) => (/^arb$/i.test(name) && get('SELECT * FROM pl_purchasers WHERE benchmark = 1')) || get('SELECT * FROM pl_purchasers WHERE name = ?', name);
  function purchaserFor(name, vendorId) {
    const found = (vendorId && get('SELECT * FROM pl_purchasers WHERE zoho_vendor_id = ?', vendorId)) || namedPurchaser(name);
    if (found) { if (vendorId && !found.zoho_vendor_id) run('UPDATE pl_purchasers SET zoho_vendor_id = ? WHERE id = ?', vendorId, found.id); return found.id; }
    return Number(run('INSERT INTO pl_purchasers (name, zoho_vendor_id, benchmark) VALUES (?, ?, ?)', name, vendorId || null, /^arb$/i.test(name) ? 1 : 0).lastInsertRowid);
  }
  // one bill, read in full: its lines replace whatever was held for it
  function saveBill(b) {
    return tx(() => {
      run('DELETE FROM pl_purchases WHERE bill_id = ?', String(b.bill_id));
      if (/^(void|draft)$/i.test(b.status || '')) return 0;
      let pid = null, n = 0;
      for (const l of b.line_items || []) {
        const item = l.item_id && get('SELECT id FROM pl_items WHERE zoho_item_id = ?', String(l.item_id));
        if (!item || !(Number(l.quantity) > 0)) continue;
        if (!pid) pid = purchaserFor(clean(b.vendor_name, 100) || 'Unnamed vendor', String(b.vendor_id || ''));
        run('INSERT OR REPLACE INTO pl_purchases (line_id, bill_id, bill_number, purchaser_id, item_id, date, qty, price) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          String(l.line_item_id), String(b.bill_id), clean(b.bill_number, 60), pid, item.id, b.date || '', Number(l.quantity), Number(l.rate) || 0);
        n++;
      }
      return n;
    });
  }

  const billSeen = (b) => get('SELECT modified FROM pl_bills WHERE bill_id = ?', String(b.bill_id))?.modified === String(b.last_modified_time || '');
  const markBill = (b) => run('INSERT OR REPLACE INTO pl_bills (bill_id, modified) VALUES (?, ?)', String(b.bill_id), String(b.last_modified_time || ''));
  // bills that Zoho no longer lists are forgotten
  function keepBills(ids) {
    const keep = new Set(ids.map(String));
    for (const r of all('SELECT bill_id FROM pl_bills')) if (!keep.has(r.bill_id)) { run('DELETE FROM pl_purchases WHERE bill_id = ?', r.bill_id); run('DELETE FROM pl_bills WHERE bill_id = ?', r.bill_id); }
  }
  // items that Zoho no longer lists as active keep their links but count as out of stock
  function keepItems(ids) {
    const keep = new Set(ids.map(String));
    for (const r of all('SELECT id, zoho_item_id FROM pl_items')) if (!keep.has(r.zoho_item_id)) run('UPDATE pl_items SET stock = 0 WHERE id = ?', r.id);
  }

  // ---------- from Zoho Commerce ----------
  // Zoho Books items have no category; Zoho Commerce has one for each SKU in the online store, in the shop's order.
  function saveCategories(list) {
    return tx(() => {
      run('DELETE FROM pl_categories');
      let n = 0;
      (list || []).forEach((c, rank) => { for (const p of c.products || []) { const sku = clean(p.SKU, 60), name = clean(c.name, 100); if (sku && name) { run('INSERT OR REPLACE INTO pl_categories (sku, name, parent, rank) VALUES (?, ?, ?, ?)', sku, name, clean(c.Parent, 100), rank); n++; } } });
      return n;
    });
  }
  // a premium item that the store does not list sits with its general twin (PXXX beside GXXX)
  const categoryOf = (sku) => (sku && (get('SELECT name, parent, rank FROM pl_categories WHERE sku = ?', sku) || (/^p/i.test(sku) && get('SELECT name, parent, rank FROM pl_categories WHERE sku = ?', 'G' + sku.slice(1))))) || null;

  // Zoho Commerce collections, as read on the last refresh
  const collections = () => all('SELECT id, name FROM pl_collections ORDER BY rank');
  function saveCollections(list) {
    tx(() => {
      run('DELETE FROM pl_collections');
      (list || []).forEach((c, rank) => { if (c.id && clean(c.name, 100)) run('INSERT OR REPLACE INTO pl_collections (id, name, rank) VALUES (?, ?, ?)', String(c.id), clean(c.name, 100), rank); });
    });
  }
  // the collection meant by a name or id; nothing (or "orphan") unlinks; otherwise it must be one Zoho has
  function collectionFor(value) {
    const v = clean(value, 100), list = collections();
    if (!v || /^orphan$/i.test(v)) return { id: '', name: '' };
    const found = list.find((c) => c.id === v || c.name.toLowerCase() === v.toLowerCase());
    if (found) return found;
    return { error: list.length ? 'Zoho Commerce has no collection "' + v + '". Its collections are: ' + list.map((c) => c.name).join(', ') + '. Use planner_refresh if it was just created.' : 'No collections have been read from Zoho yet. Use planner_refresh first.' };
  }
  const infoText = (v) => String(v == null ? '' : v).trim().slice(0, 20000);

  // from the page: rename a battery, link it to a collection, or save its info
  function edit(id, { name, collection, info } = {}) {
    const b = get('SELECT * FROM pl_batteries WHERE id = ?', Number(id));
    if (!b) return { error: 'Battery not found', status: 404 };
    const newName = name == null ? null : clean(name, 100);
    if (newName === '') return { error: 'The battery needs a name' };
    if (newName && get('SELECT id FROM pl_batteries WHERE name = ? AND id != ?', newName, b.id)) return { error: 'Another battery already has that name' };
    const link = collection == null ? null : collectionFor(collection);
    if (link && link.error) return link;
    if (newName) run('UPDATE pl_batteries SET name = ? WHERE id = ?', newName, b.id);
    if (link) run('UPDATE pl_batteries SET collection_id = ?, collection_name = ? WHERE id = ?', link.id, link.name, b.id);
    if (info != null) run('UPDATE pl_batteries SET info = ? WHERE id = ?', infoText(info), b.id);
    return { ok: true };
  }

  // switch a part's tracking on or off: an untracked part is left out of counts and order plans
  function track(partId, tracked) {
    if (typeof tracked !== 'boolean') return { error: 'Say whether to track it' };
    return run('UPDATE pl_parts SET tracked = ? WHERE id = ?', tracked ? 1 : 0, Number(partId)).changes ? { ok: true } : { error: 'Part not found', status: 404 };
  }

  // ---------- added through Claude ----------
  const bySku = (sku) => get('SELECT * FROM pl_items WHERE sku = ? COLLATE NOCASE AND sku != \'\'', clean(sku, 60));
  const battery = (name) => get('SELECT * FROM pl_batteries WHERE name = ?', clean(name, 100));
  const noSku = (sku) => ({ error: 'No Zoho item has the SKU "' + sku + '". Use find_zoho to search, or planner_refresh if it was just created in Zoho.' });

  function saveBattery(a, by) {
    const name = clean(a.name, 100); if (!name) return { error: 'The battery needs a name' };
    const old = battery(name);
    const asked = a.collection_name != null ? a.collection_name : a.collection_id;
    const link = asked == null ? null : collectionFor(asked);
    if (link && link.error) return link;
    const v = {
      collection_id: link ? link.id : old ? old.collection_id : '', collection_name: link ? link.name : old ? old.collection_name : '',
      target: num(a.target_packs) != null ? Math.max(0, Math.floor(num(a.target_packs))) : old ? old.target : 0, premium: num(a.premium_percent) != null ? Math.min(100, Math.max(0, num(a.premium_percent))) : old ? old.premium_pct : 0,
    };
    const newName = clean(a.new_name, 100) || name;
    if (old) run('UPDATE pl_batteries SET name = ?, collection_id = ?, collection_name = ?, target = ?, premium_pct = ? WHERE id = ?', newName, v.collection_id, v.collection_name, v.target, v.premium, old.id);
    else run('INSERT INTO pl_batteries (name, collection_id, collection_name, target, premium_pct, by_name, at) VALUES (?, ?, ?, ?, ?, ?, ?)', newName, v.collection_id, v.collection_name, v.target, v.premium, by, now());
    if (a.active != null) run('UPDATE pl_batteries SET active = ? WHERE name = ?', a.active ? 1 : 0, newName);
    if (a.info_html != null) run('UPDATE pl_batteries SET info = ? WHERE name = ?', infoText(a.info_html), newName);
    // a new battery goes to the bottom of the list
    if (!old) run('UPDATE pl_batteries SET position = (SELECT COALESCE(MAX(position), 0) + 1 FROM pl_batteries) WHERE name = ?', newName);
    return { saved: true, battery: newName, created: !old };
  }

  // from the page: switch a battery on or off, or swap its place with another one
  function arrange(id, { active, swap } = {}) {
    const ids = all('SELECT id FROM pl_batteries ORDER BY position, id').map((r) => r.id);
    const at = ids.indexOf(Number(id));
    if (at < 0) return { error: 'Battery not found', status: 404 };
    if (typeof active === 'boolean') run('UPDATE pl_batteries SET active = ? WHERE id = ?', active ? 1 : 0, ids[at]);
    if (swap != null) {
      const other = ids.indexOf(Number(swap));
      if (other < 0) return { error: 'Battery not found', status: 404 };
      [ids[at], ids[other]] = [ids[other], ids[at]];
      tx(() => ids.forEach((x, n) => run('UPDATE pl_batteries SET position = ? WHERE id = ?', n + 1, x)));
    }
    return { ok: true };
  }

  function savePart(a) {
    const b = battery(a.battery); if (!b) return { error: 'No battery called "' + a.battery + '". Create it with save_battery.' };
    const name = clean(a.part, 100), qty = num(a.qty_per_battery);
    if (!name || !(qty > 0)) return { error: 'A part needs a name and a quantity per battery above zero' };
    let options = Array.isArray(a.options) && a.options.length ? a.options : [{ general_sku: a.general_sku, premium_sku: a.premium_sku }];
    const multi = options.length > 1;
    const rows = [];
    for (const o of options) {
      const share = multi ? num(o.share_percent) : 100;
      if (multi && (!clean(o.material, 60) || !(share >= 0))) return { error: 'With several options, each needs a material and a share_percent' };
      const slots = [];
      for (const grade of ['general', 'premium']) {
        const sku = clean(o[grade + '_sku'], 60);
        if (!sku) { if (grade === 'general') slots.push([grade, null]); continue; }
        const item = bySku(sku); if (!item) return noSku(sku);
        slots.push([grade, item.id]);
      }
      rows.push({ material: clean(o.material, 60), share, slots });
    }
    if (multi && Math.abs(rows.reduce((t, r) => t + r.share, 0) - 100) > 0.5) return { error: 'The shares must add up to 100' };
    return tx(() => {
      const old = get('SELECT id, unit FROM pl_parts WHERE battery_id = ? AND name = ?', b.id, name);
      const first = rows[0].slots.find((s) => s[1]), unit = clean(a.unit, 20) || (old && old.unit) || (first && get('SELECT unit FROM pl_items WHERE id = ?', first[1]).unit) || 'pcs';
      let pid = old && old.id;
      if (pid) { run('UPDATE pl_parts SET qty = ?, unit = ? WHERE id = ?', qty, unit, pid); run('DELETE FROM pl_slots WHERE option_id IN (SELECT id FROM pl_options WHERE part_id = ?)', pid); run('DELETE FROM pl_options WHERE part_id = ?', pid); }
      else pid = Number(run('INSERT INTO pl_parts (battery_id, name, qty, unit) VALUES (?, ?, ?, ?)', b.id, name, qty, unit).lastInsertRowid);
      for (const r of rows) {
        const oid = Number(run('INSERT INTO pl_options (part_id, material, share) VALUES (?, ?, ?)', pid, r.material, r.share).lastInsertRowid);
        for (const [grade, item] of r.slots) run('INSERT INTO pl_slots (option_id, grade, item_id) VALUES (?, ?, ?)', oid, grade, item);
      }
      if (a.track != null) run('UPDATE pl_parts SET tracked = ? WHERE id = ?', a.track ? 1 : 0, pid);
      return { saved: true, battery: b.name, part: name, qty_per_battery: qty, unit, orphans: rows.filter((r) => !r.slots.some((s) => s[1])).map((r) => r.material || name) };
    });
  }

  function linkSku(a) {
    const b = battery(a.battery); if (!b) return { error: 'No battery called "' + a.battery + '"' };
    const part = get('SELECT * FROM pl_parts WHERE battery_id = ? AND name = ?', b.id, clean(a.part, 100)); if (!part) return { error: b.name + ' has no part called "' + a.part + '"' };
    const options = all('SELECT * FROM pl_options WHERE part_id = ?', part.id);
    const option = options.length === 1 ? options[0] : options.find((o) => o.material.toLowerCase() === clean(a.material, 60).toLowerCase());
    if (!option) return { error: 'Say which material: ' + options.map((o) => o.material).join(', ') };
    const grade = a.grade === 'premium' ? 'premium' : 'general';
    const item = clean(a.sku, 60) ? bySku(a.sku) : null;
    if (clean(a.sku, 60) && !item) return noSku(a.sku);
    if (!item && grade === 'premium') run('DELETE FROM pl_slots WHERE option_id = ? AND grade = ?', option.id, grade);
    else run('INSERT OR REPLACE INTO pl_slots (option_id, grade, item_id) VALUES (?, ?, ?)', option.id, grade, item ? item.id : null);
    return { saved: true, battery: b.name, part: part.name, material: option.material, grade, linked_to: item ? item.sku + ' ' + item.name : 'nothing (orphan)' };
  }

  function savePurchaser(a) {
    const name = clean(a.name, 100); if (!name) return { error: 'The purchaser needs a name' };
    // when the benchmark is being moved, the exact name comes first
    const old = (a.benchmark && get('SELECT * FROM pl_purchasers WHERE name = ?', name)) || namedPurchaser(name);
    const id = old ? old.id : purchaserFor(name, clean(a.zoho_vendor_id, 40));
    if (a.phone) run('UPDATE pl_purchasers SET phone = ? WHERE id = ?', clean(a.phone, 30), id);
    if (a.zoho_vendor_id) run('UPDATE pl_purchasers SET zoho_vendor_id = ? WHERE id = ?', clean(a.zoho_vendor_id, 40), id);
    if (a.benchmark != null) tx(() => { if (a.benchmark) run('UPDATE pl_purchasers SET benchmark = 0'); run('UPDATE pl_purchasers SET benchmark = ? WHERE id = ?', a.benchmark ? 1 : 0, id); });
    return { saved: true, purchaser: get('SELECT name, phone, zoho_vendor_id, benchmark FROM pl_purchasers WHERE id = ?', id) };
  }

  function saveQuote(a, by) {
    const item = bySku(a.sku); if (!item) return noSku(a.sku);
    const rate = num(a.price); if (!(rate > 0)) return { error: 'The price must be above zero' };
    const p = savePurchaser({ name: a.purchaser, phone: a.phone }); if (p.error) return p;
    const id = namedPurchaser(clean(a.purchaser, 100)).id;
    const old = get('SELECT * FROM pl_quotes WHERE purchaser_id = ? AND item_id = ?', id, item.id);
    const moq = num(a.buy_moq) != null ? Math.max(0, num(a.buy_moq)) : old ? old.buy_moq : 0, days = num(a.delivery_days) != null ? Math.max(0, Math.round(num(a.delivery_days))) : old ? old.lead_days : null;
    // the rate is for the supplier's unit; the price kept is for one piece, so suppliers compare like with like
    const pieces = num(a.pieces_per_unit) > 0 ? num(a.pieces_per_unit) : old ? old.pieces : 1, unit = a.unit != null ? clean(a.unit, 20) : old ? old.unit : '';
    const price = Math.round(rate / pieces * 10000) / 10000;
    run('INSERT OR REPLACE INTO pl_quotes (purchaser_id, item_id, price, buy_moq, lead_days, quoted_on, by_name, unit, pieces) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, item.id, price, moq, days, now().slice(0, 10), by, unit, pieces);
    return { saved: true, sku: item.sku, purchaser: p.purchaser.name, rate, unit: unit || item.unit, pieces_per_unit: pieces, price_per_piece: price, buy_moq: moq, delivery_days: days };
  }

  function saveItemDetails(a) {
    const item = bySku(a.sku); if (!item) return noSku(a.sku);
    return tx(() => {
      for (const d of Array.isArray(a.details) ? a.details : []) {
        const key = clean(d.name, 60), value = clean(d.value, 300); if (!key) continue;
        if (value) run('INSERT OR REPLACE INTO pl_details (item_id, key, value) VALUES (?, ?, ?)', item.id, key, value); else run('DELETE FROM pl_details WHERE item_id = ? AND key = ?', item.id, key);
      }
      if (num(a.sale_moq) != null) run('UPDATE pl_items SET sale_moq = ? WHERE id = ?', num(a.sale_moq) > 0 ? num(a.sale_moq) : null, item.id);
      return { saved: true, sku: item.sku, note: (item.min_order ?? item.zoho_moq) != null ? 'Zoho has its own sale MOQ for this item (' + (item.min_order ?? item.zoho_moq) + '), which is the one used.' : undefined };
    });
  }

  function remove(a) {
    if (a.what === 'quote') {
      const item = bySku(a.sku), p = namedPurchaser(clean(a.purchaser, 100));
      if (!item || !p || !run('DELETE FROM pl_quotes WHERE purchaser_id = ? AND item_id = ?', p.id, item.id).changes) return { error: 'No such quote' };
      return { removed: 'quote', sku: item.sku };
    }
    const b = battery(a.battery); if (!b) return { error: 'No battery called "' + a.battery + '"' };
    const parts = a.what === 'part' ? all('SELECT id FROM pl_parts WHERE battery_id = ? AND name = ?', b.id, clean(a.part, 100)) : all('SELECT id FROM pl_parts WHERE battery_id = ?', b.id);
    if (a.what === 'part' && !parts.length) return { error: b.name + ' has no part called "' + a.part + '"' };
    tx(() => {
      for (const p of parts) { run('DELETE FROM pl_slots WHERE option_id IN (SELECT id FROM pl_options WHERE part_id = ?)', p.id); run('DELETE FROM pl_options WHERE part_id = ?', p.id); run('DELETE FROM pl_parts WHERE id = ?', p.id); }
      if (a.what === 'battery') run('DELETE FROM pl_batteries WHERE id = ?', b.id);
    });
    return { removed: a.what, battery: b.name };
  }

  // ---------- reading and calculating ----------
  // purchasers of one item, the benchmark first and then cheapest first. The price is the last bill's, else the quoted one.
  function buyers(itemId) {
    const people = new Map(all('SELECT * FROM pl_purchasers').map((p) => [p.id, p]));
    const quotes = new Map(all('SELECT * FROM pl_quotes WHERE item_id = ?', itemId).map((q) => [q.purchaser_id, q]));
    const bought = new Map();
    for (const h of all('SELECT * FROM pl_purchases WHERE item_id = ? ORDER BY date, bill_number', itemId)) { if (!bought.has(h.purchaser_id)) bought.set(h.purchaser_id, []); bought.get(h.purchaser_id).push({ date: h.date, qty: h.qty, price: h.price, bill: h.bill_number }); }
    const list = [...new Set([...quotes.keys(), ...bought.keys()])].map((pid) => {
      const p = people.get(pid), q = quotes.get(pid), h = bought.get(pid) || [], last = h[h.length - 1], prev = h[h.length - 2];
      return { name: p.name, phone: p.phone, in_zoho: !!p.zoho_vendor_id, benchmark: !!p.benchmark, price: last ? last.price : q.price, previous: prev ? prev.price : null, quoted: q ? q.price : null,
        buy_moq: q ? q.buy_moq : 0, days: q ? q.lead_days : null, history: h,
        unit: !last && q ? q.unit : '', per: !last && q ? q.pieces : 1 };
    }).sort((a, b) => a.price - b.price);
    const mark = [...people.values()].find((p) => p.benchmark), ref = list.find((b) => b.benchmark);
    for (const b of list) b.vs_benchmark = ref && b !== ref && ref.price ? round2((b.price - ref.price) / ref.price * 100) : null;
    const out = ref ? [ref, ...list.filter((b) => b !== ref)] : list;
    return mark && !ref ? [{ name: mark.name, benchmark: true, price: null, history: [] }, ...out] : out;
  }

  function load() {
    const items = new Map();
    for (const r of all('SELECT * FROM pl_items WHERE id IN (SELECT item_id FROM pl_slots WHERE item_id IS NOT NULL)')) {
      items.set(r.id, { id: r.id, sku: r.sku, name: r.name, unit: r.unit, stock: r.stock, rate: r.rate, hsn: r.hsn, gst: r.gst, sale_moq: r.min_order ?? r.zoho_moq ?? r.sale_moq, cost: r.cost, zoho_item_id: r.zoho_item_id,
        category: categoryOf(r.sku), buyers: buyers(r.id), details: all('SELECT key AS name, value FROM pl_details WHERE item_id = ?', r.id) });
    }
    // Zoho's cost price; where Zoho has none, the price on the last bill
    for (const i of items.values()) {
      if (i.cost) continue;
      const last = get('SELECT price FROM pl_purchases WHERE item_id = ? ORDER BY date DESC, bill_number DESC LIMIT 1', i.id);
      if (last && last.price > 0) { i.cost = last.price; i.cost_from_bill = true; }
    }
    const batteries = all('SELECT * FROM pl_batteries ORDER BY position, id').map((b) => ({
      id: b.id, active: !!b.active, name: b.name, collection: b.collection_name, collection_id: b.collection_id, info: b.info, target: b.target, premium_percent: b.premium_pct,
      parts: all('SELECT * FROM pl_parts WHERE battery_id = ? ORDER BY id', b.id).map((p) => ({ id: p.id, tracked: !!p.tracked, name: p.name, qty: p.qty, unit: p.unit,
        options: all('SELECT * FROM pl_options WHERE part_id = ? ORDER BY id', p.id).map((o) => {
          const slots = all('SELECT * FROM pl_slots WHERE option_id = ?', o.id), of = (g) => slots.find((s) => s.grade === g);
          return { material: o.material, share: o.share, general: of('general') ? of('general').item_id : null, premium: of('premium') ? of('premium').item_id : null };
        }) })),
    }));
    return { batteries, items };
  }

  const label = (p, o) => p.name + (o.material ? ' · ' + o.material : '');
  // the options that can be counted: mapped to at least one item, and taken by some customers
  const counted = (b, items) => b.parts.filter((p) => p.tracked).flatMap((p) => p.options.map((o) => ({ p, o, per: p.qty * o.share / 100, g: items.get(o.general), pr: items.get(o.premium) }))).filter((x) => x.per > 0 && (x.g || x.pr));
  const stockOf = (i) => (i ? Math.max(0, i.stock) : 0);

  function figures(b, items) {
    const rows = counted(b, items);
    const packs = (stock) => (rows.length ? Math.min(...rows.map((x) => Math.floor(stock(x) / x.per + 1e-9))) : 0);
    const standard = packs((x) => stockOf(x.g)), premium = packs((x) => stockOf(x.g) + stockOf(x.pr));
    const limit = (n, stock) => { const x = rows.find((r) => Math.floor(stock(r) / r.per + 1e-9) === n); return x ? label(x.p, x.o) : ''; };
    // how a premium-first build of the buildable packs draws on stock
    const draws = rows.map((x) => { const need = x.per * premium, fromPremium = Math.min(stockOf(x.pr), need); return { x, premium: fromPremium, general: need - fromPremium }; });
    // A pack count is only given when every tracked part is there for at least one pack
    const wanted = b.parts.filter((p) => p.tracked).flatMap((p) => p.options.filter((o) => p.qty * o.share > 0).map((o) => ({ name: label(p, o), per: p.qty * o.share / 100, g: items.get(o.general), pr: items.get(o.premium) })));
    const missing = (stock) => wanted.filter((x) => !(x.g || x.pr) || stock(x) < x.per - 1e-9).map((x) => x.name);
    const standard_missing = missing((x) => stockOf(x.g)), premium_missing = missing((x) => stockOf(x.g) + stockOf(x.pr));
    return { shown_standard: wanted.length && !standard_missing.length ? standard : null, shown_premium: wanted.length && !premium_missing.length ? premium : null, standard_missing, premium_missing,
      standard, premium, standard_limit: limit(standard, (x) => stockOf(x.g)), premium_limit: limit(premium, (x) => stockOf(x.g) + stockOf(x.pr)),
      orphans: b.parts.filter((p) => p.tracked).flatMap((p) => p.options.filter((o) => !items.get(o.general) && !items.get(o.premium)).map((o) => label(p, o))),
      draws, draw_list: draws.map((d) => ({ name: label(d.x.p, d.x.o), unit: d.x.p.unit, premium: up(d.premium, d.x.p.unit), general: up(d.general, d.x.p.unit), has_premium: !!d.x.pr })) };
  }

  // what is needed to make the planned packs, per item; premium share goes to the premium item, spare premium covers general need
  function needs(plans, items) {
    const want = new Map();
    for (const { b, packs, premium } of plans) for (const p of b.parts.filter((x) => x.tracked)) for (const o of p.options) {
      const g = items.get(o.general), pr = items.get(o.premium), total = up(p.qty * packs * o.share / 100 * (p.options.length > 1 ? 1.1 : 1), p.unit);
      if (!total) continue;
      const key = (o.general || 'none:' + label(p, o)) + '/' + (o.premium || '');
      const w = want.get(key) || { name: label(p, o), unit: p.unit, g, pr, general: 0, premium: 0 };
      const prem = pr ? up(total * premium / 100, p.unit) : 0;
      w.premium += prem; w.general += total - prem; want.set(key, w);
    }
    const byItem = new Map(), lost = [];
    const add = (item, name, unit, need) => { const r = byItem.get(item.id) || { item_id: item.id, sku: item.sku, name, unit, need: 0, stock: item.stock }; r.need += need; byItem.set(item.id, r); };
    for (const w of want.values()) {
      const spare = w.pr ? Math.max(0, stockOf(w.pr) - w.premium) : 0;
      if (w.pr) add(w.pr, w.name + ' (Premium)', w.unit, w.premium);
      const general = Math.max(0, w.general - spare);
      if (w.g) add(w.g, w.name + (w.pr ? ' (General)' : ''), w.unit, general); else if (general) lost.push({ name: w.name, unit: w.unit, need: round2(general) });
    }
    return { rows: [...byItem.values()].map((r) => ({ ...r, need: up(r.need, r.unit) })), lost };
  }

  function orderPlan({ battery: name, packs, premium_percent } = {}) {
    const { batteries, items } = load();
    const chosen = name ? batteries.filter((b) => b.name.toLowerCase() === clean(name, 100).toLowerCase()) : batteries.filter((b) => b.active);
    if (name && !chosen.length) return { error: 'No battery called "' + name + '"' };
    const plans = chosen.map((b) => ({ b, packs: num(packs) != null ? Math.max(0, Math.floor(num(packs))) : b.target, premium: num(premium_percent) != null ? Math.min(100, Math.max(0, num(premium_percent))) : b.premium_percent }));
    const { rows, lost } = needs(plans, items);
    const order = [], enough = [];
    for (const r of rows) {
      const short = up(Math.max(0, r.need - r.stock), r.unit);
      if (!short) { enough.push(r.name); continue; }
      const choices = items.get(r.item_id).buyers.filter((b) => b.price > 0).sort((a, b) => a.price - b.price).slice(0, 2).map((b) => {
        const qty = Math.max(short, b.buy_moq || 0);
        return { purchaser: b.name, phone: b.phone, price: b.price, vs_benchmark: b.vs_benchmark, buy_moq: b.buy_moq, days: b.days, qty, cost: round2(qty * b.price) };
      });
      order.push({ name: r.name, sku: r.sku, unit: r.unit, need: r.need, stock: r.stock, short, first: choices[0] || null, second: choices[1] || null,
        second_cheaper_by: choices[1] && choices[1].cost < choices[0].cost ? round2(choices[0].cost - choices[1].cost) : 0 });
    }
    return { batteries: plans.map((p) => ({ name: p.b.name, packs: p.packs, premium_percent: p.premium })), order, total: round2(order.reduce((t, r) => t + (r.first ? r.first.cost : 0), 0)), enough, not_planned: lost };
  }

  // stock that is neither used by the packs buildable now nor needed for the targets, and is at least one sale MOQ
  function trading(batteries, items) {
    const used = new Map(), add = (i, n) => { if (i) used.set(i.id, (used.get(i.id) || 0) + n); };
    for (const b of batteries) for (const d of figures(b, items).draws) { add(d.x.g, d.general); add(d.x.pr, d.premium); }
    const target = new Map(needs(batteries.map((b) => ({ b, packs: b.target, premium: b.premium_percent })), items).rows.map((r) => [r.item_id, r.need]));
    return [...used.entries()].map(([id, u]) => {
      const i = items.get(id), extra = down(stockOf(i) - Math.max(u, target.get(id) || 0), i.unit);
      return { item_id: id, sku: i.sku, name: i.name, unit: i.unit, qty: extra, value: round2(extra * i.rate), sale_moq: i.sale_moq };
    }).filter((r) => r.qty > 0 && r.qty >= (r.sale_moq || 0)).sort((a, b) => b.value - a.value);
  }

  // everything the planner page shows, in one piece
  function overview() {
    const { batteries, items } = load();
    return {
      batteries: batteries.map((b) => { const { draws, shown_standard, shown_premium, ...f } = figures(b, items); return { ...b, ...f, standard: shown_standard, premium: shown_premium }; }),
      collections: collections(), items: Object.fromEntries(items), trading: trading(batteries.filter((b) => b.active), items),
      item_count: get('SELECT COUNT(*) AS n FROM pl_items').n, bill_lines: get('SELECT COUNT(*) AS n FROM pl_purchases').n,
    };
  }

  function findItems(q) {
    const like = '%' + clean(q, 60).replace(/[\\%_]/g, (c) => '\\' + c).replace(/\s+/g, '%') + '%';
    return all("SELECT sku, name, unit, stock, zoho_item_id, COALESCE(min_order, zoho_moq, sale_moq) AS sale_moq FROM pl_items WHERE name LIKE ? ESCAPE '\\' OR sku LIKE ? ESCAPE '\\' ORDER BY name LIMIT 25", like, like);
  }
  function itemHistory(sku) {
    const item = bySku(sku); if (!item) return noSku(sku);
    return { sku: item.sku, name: item.name, unit: item.unit, stock: item.stock, sale_moq: item.min_order ?? item.zoho_moq ?? item.sale_moq, cost: item.cost, selling_price: item.rate, details: all('SELECT key AS name, value FROM pl_details WHERE item_id = ?', item.id), purchasers: buyers(item.id) };
  }

  // one row per battery, part, option, grade and purchaser, for the CSV download
  function exportRows() {
    const { batteries, items } = load();
    const rows = [['Battery', 'Status', 'Zoho collection', 'Target packs', 'Premium %', 'Part', 'Qty per battery', 'Unit', 'Material', 'Share %', 'Grade', 'SKU', 'Zoho item', 'Stock', 'Sale MOQ', 'Purchaser', 'Price', 'Against ARB %', 'Buying MOQ', 'Delivery days', 'Last bought', 'Category', 'Tracked', 'Cost price', 'Selling price']];
    for (const b of batteries) for (const p of b.parts) for (const o of p.options) for (const grade of ['premium', 'general']) {
      if (grade === 'premium' && !o.premium) continue;
      const i = items.get(o[grade]);
      const head = [b.name, b.active ? 'Active' : 'Inactive', b.collection, b.target, b.premium_percent, p.name, p.qty, p.unit, o.material, o.share, grade, i ? i.sku : '', i ? i.name : 'ORPHAN', i ? i.stock : '', i && i.sale_moq != null ? i.sale_moq : ''];
      for (const s of i && i.buyers.length ? i.buyers : [null]) {
        const last = s && s.history[s.history.length - 1];
        rows.push([...head, ...(s ? [s.name, s.price ?? 'to find out', s.vs_benchmark ?? '', s.buy_moq ?? '', s.days ?? '', last ? last.date : ''] : ['', '', '', '', '', '']), i && i.category ? i.category.name : '', p.tracked ? 'Yes' : 'No', i && i.cost ? i.cost : '', i ? i.rate : '']);
      }
    }
    return rows;
  }

  return { upsertItem, saveBill, saveCategories, saveCollections, edit, linkedItems, saveItemFull, track, billSeen, markBill, keepBills, keepItems, saveBattery, arrange, savePart, linkSku, savePurchaser, saveQuote, saveItemDetails, remove, overview, orderPlan, findItems, itemHistory, exportRows };
}

module.exports = { createPlanner };

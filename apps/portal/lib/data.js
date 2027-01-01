// Customers, their log, contacts, files, and what was read from Zoho Books. Every write names who made it. A mobile number is
// the key of a customer: it is cleaned to 10 digits first, and a second row with the same number is refused.
'use strict';
const fs = require('fs');
const filecheck = require('./filecheck');
const path = require('path');
const crypto = require('crypto');

const TYPES = ['note', 'call', 'whatsapp', 'visit', 'quote', 'order', 'payment', 'dispatch', 'followup'];
const SOURCES = ['email', 'whatsapp', 'call', 'indiamart', 'website', 'instagram', 'linkedin', 'referral', 'exhibition', 'walk_in', 'other'];
const BUYER_TYPES = ['trader', 'oem', 'unknown']; // OEM: makes its own products with what it buys
const BUSINESSES = ['battery_pack_maker', 'ev_maker', 'solar_storage', 'ups_inverter', 'repair_service', 'diy_hobby', 'institution_rnd', 'reseller_dealer', 'other'];
const URGENCY = ['immediate', 'within_a_month', 'later', 'exploring'];
const ENUMS = { source: SOURCES, buyer_type: BUYER_TYPES, business: BUSINESSES, urgency: URGENCY };
const TEXT = { address: 300, about: 500, name: 100, company: 100, email: 100, city: 60, state: 60, source_detail: 200, looking_for: 500, application: 300, cell_format: 100, monthly_volume: 100 };
const PROFILE = ['name', 'company', 'email', 'address', 'city', 'state', 'pincode', 'gstin', 'about', 'source', 'source_detail', 'buyer_type', 'business', 'looking_for', 'application', 'cell_format', 'monthly_volume', 'urgency'];
// what a salesperson should try to learn about a battery customer, with the question to ask
const ASK = {
  company: 'Which company or shop are they from?', about: 'What does the company do?', address: 'What is their full address?', city: 'Which city are they in?', state: 'Which state?',
  source: 'Where did they come from (email, WhatsApp, call, IndiaMART, website, referral)?', buyer_type: 'Are they a trader (buys to resell) or an OEM (makes products with it)?',
  business: 'What do they do (battery pack maker, EV maker, solar storage, UPS/inverter, repair, DIY, institution, reseller)?',
  looking_for: 'What are they looking for (nickel strip, cells, BMS, busbar, holders...)?', application: 'What will they use it for (e-bike, solar, power tool...)?',
  cell_format: 'Which cell type or size (18650, 21700, 32650, LiFePO4...)?', monthly_volume: 'How much do they need, and how often?', urgency: 'How soon do they need it?', email: 'What is their email?', gstin: 'What is their GST number?',
};

const NOTE_ERR = 'Add a short description of one or two lines saying what this file is (at least a few words), so the team knows what they are looking at. Nothing was saved.';
const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const clean = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
// "+91 98111 22233", "098111-22233" and "9811122233" are the same number; anything that is not an Indian mobile gives ''
function mobile(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2); else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : '';
}

module.exports = function data({ get, all, run, audit, plain, dataDir, tx }) {
  const like = (s) => '%' + String(s).replace(/[\\%_]/g, (c) => '\\' + c) + '%';

  // validate the profile fields that were given; blanks are ignored so an update can never wipe what is known
  function profile(input) {
    const out = {};
    for (const k of PROFILE) {
      if (input[k] == null) continue;
      let v = clean(input[k], TEXT[k] || 40); if (!v) continue;
      if (ENUMS[k]) { v = v.toLowerCase().replace(/[\s-]+/g, '_'); if (k === 'buyer_type' && v === 'non_trader') v = 'oem'; if (!ENUMS[k].includes(v)) return { error: k + ' must be one of: ' + ENUMS[k].join(', ') }; }
      if (k === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { error: 'That email does not look right' };
      if (k === 'pincode') { v = v.replace(/\s/g, ''); if (!/^\d{6}$/.test(v)) return { error: 'The pincode has 6 digits' }; }
      if (k === 'gstin') { v = v.toUpperCase().replace(/\s/g, ''); if (!/^[0-9A-Z]{15}$/.test(v)) return { error: 'A GST number has 15 letters and digits' }; }
      out[k] = v;
    }
    return { fields: out };
  }
  const missing = (c) => Object.keys(ASK).filter((k) => !c[k] || (k === 'buyer_type' && c[k] === 'unknown'));

  const repo = {
    TYPES, SOURCES, BUYER_TYPES, BUSINESSES, URGENCY, mobile,

    // ================= customers =================
    addCustomer(input, by) {
      const m = mobile(input.mobile);
      if (!m) return { error: 'A valid 10-digit Indian mobile number is needed in the "mobile" field (it is the customer\'s key), for example 98111 22233. Received: ' + (input.mobile == null ? 'nothing' : '"' + clean(input.mobile, 30) + '"') };
      const dup = get('SELECT name FROM customers WHERE mobile = ?', m);
      if (dup) return { error: 'A customer with mobile ' + m + ' already exists: ' + dup.name + '. Use update_customer to add more details.', exists: true };
      const p = profile(input); if (p.error) return p;
      if (!p.fields.name) return { error: 'The customer needs a name' };
      const t = now(), f = { ...{ company: '', email: '', address: '', about: '', city: '', state: '', pincode: '', gstin: '', source: '', source_detail: '', buyer_type: 'unknown', business: '', looking_for: '', application: '', cell_format: '', monthly_volume: '', urgency: '' }, ...p.fields };
      run('INSERT INTO customers (mobile, name, company, email, address, about, city, state, pincode, gstin, source, source_detail, buyer_type, business, looking_for, application, cell_format, monthly_volume, urgency, owner_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        m, f.name, f.company, f.email, f.address, f.about, f.city, f.state, f.pincode, f.gstin, f.source, f.source_detail, f.buyer_type, f.business, f.looking_for, f.application, f.cell_format, f.monthly_volume, f.urgency, null, by, t, t);
      audit(by, 'Added customer ' + f.name + ' (' + m + ')');
      const c = repo.customer(m);
      return { customer: c, missing: missing(c) };
    },
    updateCustomer(m0, input, by) {
      const m = mobile(m0), c = m && get('SELECT * FROM customers WHERE mobile = ?', m);
      if (!c) return { error: 'No customer with that mobile number', status: 404 };
      const p = profile(input); if (p.error) return p;
      const changed = Object.keys(p.fields).filter((k) => p.fields[k] !== c[k]);
      if (!changed.length) return { customer: repo.customer(m), changed: [], missing: missing(c) };
      run('UPDATE customers SET ' + changed.map((k) => k + ' = ?').join(', ') + ', updated_at = ? WHERE mobile = ?', ...changed.map((k) => p.fields[k]), now(), m);
      audit(by, 'Updated ' + c.name + ' (' + changed.join(', ') + ')');
      const fresh = repo.customer(m);
      return { customer: fresh, changed, missing: missing(fresh) };
    },
    addInteraction({ mobile: m0, type, summary, amount, nextDate }, by) {
      const m = mobile(m0), c = m && get('SELECT name FROM customers WHERE mobile = ?', m);
      if (!c) return { error: 'No customer with that mobile number', status: 404 };
      if (!TYPES.includes(type)) return { error: 'Type must be one of: ' + TYPES.join(', ') };
      summary = clean(summary, 2000); if (!summary) return { error: 'Say what happened' };
      if (nextDate && !/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return { error: 'The follow-up date must look like 2026-12-31' };
      const i = { id: id(), customer_mobile: m, type, summary, amount: amount == null || amount === '' ? null : Number(amount), next_date: nextDate || null, by_member: by, at: now() };
      if (i.amount != null && !Number.isFinite(i.amount)) return { error: 'The amount must be a number' };
      run('INSERT INTO interactions (id, customer_mobile, type, summary, amount, next_date, by_member, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', i.id, i.customer_mobile, i.type, i.summary, i.amount, i.next_date, i.by_member, i.at);
      audit(by, 'Logged ' + type + ' for ' + c.name);
      return { interaction: i };
    },
    addFile({ mobile: m0, interactionId, name, note, buffer }, by) {
      const m = mobile(m0), c = m && get('SELECT name FROM customers WHERE mobile = ?', m);
      if (!c) return { error: 'No customer with that mobile number', status: 404 };
      if (buffer && buffer.length > 10 * 1024 * 1024) return { error: 'The file is too big (10 MB at most)' };
      const ck = filecheck.check(name, buffer); if (!ck.ok) return { error: ck.error };
      const nt = clean(note, 240); if (nt.length < 8) return { error: NOTE_ERR };
      const f = { id: id(), customer_mobile: m, interaction_id: interactionId || null, name: clean(name, 150).replace(/[\\/:*?"<>|]/g, '') || 'file', mime: ck.mime, size: buffer.length, note: nt, by_member: by, at: now() };
      fs.writeFileSync(path.join(dataDir, 'files', f.id), buffer);
      run('INSERT INTO files (id, customer_mobile, interaction_id, name, mime, size, note, by_member, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', f.id, f.customer_mobile, f.interaction_id, f.name, f.mime, f.size, f.note, f.by_member, f.at);
      audit(by, 'Uploaded ' + f.name + ' for ' + c.name);
      return { file: f };
    },
    // search looks at names, companies, places, what they want, and the text of everything that happened with them
    customers({ q, buyer, state, sort } = {}) {
      const where = [], args = [];
      const term = clean(q, 60).toLowerCase(), dg = String(q || '').replace(/\D/g, '');
      if (term) {
        const cols = ['name', 'company', 'email', 'city', 'state', 'gstin', 'source_detail', 'looking_for', 'application', 'cell_format', 'business', 'source'];
        const ors = cols.map((c) => "lower(c." + c + ") LIKE ? ESCAPE '\\'");
        args.push(...cols.map(() => like(term)));
        ors.push("EXISTS (SELECT 1 FROM interactions x WHERE x.customer_mobile = c.mobile AND lower(x.summary) LIKE ? ESCAPE '\\')"); args.push(like(term));
        if (dg.length >= 3) { ors.push('c.mobile LIKE ?'); args.push('%' + dg + '%'); }
        where.push('(' + ors.join(' OR ') + ')');
      }
      if (state) { where.push('lower(c.state) = ?'); args.push(String(state).toLowerCase()); }
      if (buyer) { where.push('c.buyer_type = ?'); args.push(buyer); }
      const rows = all(`SELECT c.*, cb.name AS created_by_name,
          (SELECT MAX(date) FROM zoho_docs d WHERE d.customer_mobile = c.mobile AND d.kind = 'invoice') AS last_invoice,
          (SELECT MAX(date) FROM zoho_docs d WHERE d.customer_mobile = c.mobile AND d.kind = 'quote') AS last_quote,
          (SELECT MAX(date) FROM zoho_docs d WHERE d.customer_mobile = c.mobile) AS last_doc,
          (SELECT COALESCE(SUM(balance), 0) FROM zoho_docs d WHERE d.customer_mobile = c.mobile AND d.kind = 'invoice' AND d.status NOT IN ('void', 'draft')) AS due,
          (SELECT COUNT(*) FROM interactions i WHERE i.customer_mobile = c.mobile) AS interactions,
          (SELECT MAX(at) FROM interactions i WHERE i.customer_mobile = c.mobile) AS last_at,
          (SELECT MIN(next_date) FROM interactions i WHERE i.customer_mobile = c.mobile AND next_date >= ?) AS next_follow_up,
          (SELECT next_date FROM interactions i WHERE i.customer_mobile = c.mobile ORDER BY at DESC, rowid DESC LIMIT 1) AS latest_next
        FROM customers c LEFT JOIN members cb ON cb.id = c.created_by ${where.length ? 'WHERE ' + where.join(' AND ') : ''} `, new Date().toISOString().slice(0, 10), ...args).map(plain);
      // "last updated" is the latest activity: a log entry, a document from Zoho, or being created. Copying details in does not count.
      for (const r of rows) r.last_update = [r.created_at, r.last_at, r.last_doc].filter(Boolean).sort().pop() || r.created_at;
      const newest = (k) => (a, b) => String(b[k] || '').localeCompare(String(a[k] || '')) || a.name.localeCompare(b.name);
      const by = { invoice: newest('last_invoice'), quote: newest('last_quote'), log: newest('last_at'), due: (a, b) => b.due - a.due || a.name.localeCompare(b.name), name: (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) };
      return rows.sort(by[sort] || newest('last_update'));
    },
    customer(m0) {
      const m = mobile(m0); if (!m) return null;
      const c = get('SELECT c.*, cb.name AS created_by_name FROM customers c LEFT JOIN members cb ON cb.id = c.created_by WHERE c.mobile = ?', m);
      if (!c) return null;
      return {
        ...c,
        interactions: all('SELECT i.*, mm.name AS by_name FROM interactions i LEFT JOIN members mm ON mm.id = i.by_member WHERE i.customer_mobile = ? ORDER BY i.at DESC, i.rowid DESC', m).map(plain),
        files: all('SELECT f.*, mm.name AS by_name FROM files f LEFT JOIN members mm ON mm.id = f.by_member WHERE f.customer_mobile = ? ORDER BY f.at DESC', m).map(plain),
        contacts: all('SELECT * FROM customer_contacts WHERE customer_mobile = ? ORDER BY name COLLATE NOCASE', m).map(plain),
        missing: missing(c),
      };
    },
    states: () => all("SELECT state, COUNT(*) AS n FROM customers WHERE state != '' GROUP BY lower(state) ORDER BY state COLLATE NOCASE").map(plain),
    // what Zoho Books says right now about one customer. It replaces what was saved before, so the CRM mirrors Zoho:
    // profile fields Zoho has a value for are overwritten, and documents Zoho no longer lists disappear.
    saveZoho(m0, { contactId, contactName, fields, docs }, by) {
      const m = mobile(m0), c = m && get('SELECT * FROM customers WHERE mobile = ?', m);
      if (!c) return { error: 'No customer with that mobile number', status: 404 };
      const t = now(), changed = [];
      const set = {};
      for (const [k, max] of Object.entries({ company: 100, email: 100, gstin: 15, address: 300, city: 60, state: 60, pincode: 6 })) {
        const v = clean(fields[k], max); if (v && v !== c[k]) { set[k] = v; changed.push(k); }
      }
      tx(() => {
        const cols = Object.keys(set);
        run('UPDATE customers SET ' + cols.map((k) => k + ' = ?, ').join('') + "zoho_status = 'created', zoho_id = ?, zoho_contact = ?, zoho_checked_at = ?, updated_at = ? WHERE mobile = ?", ...cols.map((k) => set[k]), String(contactId), clean(contactName, 100), t, t, m);
        run('DELETE FROM zoho_docs WHERE customer_mobile = ?', m);
        for (const d of docs) run('INSERT OR REPLACE INTO zoho_docs (customer_mobile, kind, number, date, due_date, expiry, total, balance, status, synced_at, synced_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          m, d.kind, clean(d.number, 40), d.date || null, d.dueDate || null, d.expiry || null, Number(d.total) || 0, Number(d.balance) || 0, clean(d.status, 30), t, by);
      });
      audit(by, 'Refreshed ' + c.name + ' from Zoho Books');
      return { changed };
    },
    notInZoho(m0, by) {
      const m = mobile(m0), c = m && get('SELECT name FROM customers WHERE mobile = ?', m);
      if (!c) return;
      run("UPDATE customers SET zoho_status = 'not_created', zoho_id = '', zoho_contact = '', zoho_checked_at = ? WHERE mobile = ?", now(), m);
      audit(by, c.name + ' was not found in Zoho Books');
    },
    // ---- the every-minute sync: what changed in Zoho Books ----
    // a customer contact: update the customer it belongs to, or add them if their mobile number is new. Without a mobile it is skipped.
    syncContact(z) {
      const m = mobile(z.mobile) || mobile(z.phone);
      let c = get('SELECT * FROM customers WHERE zoho_id = ?', String(z.contact_id)) || (m && get('SELECT * FROM customers WHERE mobile = ?', m));
      if (!c && !m) return 'skipped';
      const t = now(), company = clean(z.company_name, 100), email = clean(z.email, 100), gstin = clean(z.gst_no, 15);
      if (!c) {
        run('INSERT INTO customers (mobile, name, company, email, gstin, zoho_status, zoho_id, zoho_contact, zoho_checked_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          m, clean(z.contact_name, 100) || company || m, company, email, gstin, 'created', String(z.contact_id), clean(z.contact_name, 100), t, clean(z.created_time, 30) ? new Date(z.created_time).toISOString() : t, t);
        return 'added';
      }
      run("UPDATE customers SET company = ?, email = ?, gstin = ?, zoho_status = 'created', zoho_id = ?, zoho_contact = ?, zoho_detail = 0, zoho_checked_at = ? WHERE mobile = ?", company || c.company, email || c.email, gstin || c.gstin, String(z.contact_id), clean(z.contact_name, 100), t, c.mobile);
      return 'updated';
    },
    // the address is only in the single-contact read, so it is filled in a few customers at a time
    needAddress: (limit) => all("SELECT mobile, zoho_id FROM customers WHERE zoho_id != '' AND zoho_detail = 0 ORDER BY updated_at DESC LIMIT ?", limit).map(plain),
    setAddress(m, a = {}) {
      const pin = String(a.zip || '').replace(/\s/g, '');
      const v = { address: clean([a.address, a.street2].filter(Boolean).join(', '), 300), city: clean(a.city, 60), state: clean(a.state, 60), pincode: /^\d{6}$/.test(pin) ? pin : '' };
      const cols = Object.keys(v).filter((k) => v[k]);
      run('UPDATE customers SET ' + cols.map((k) => k + ' = ?, ').join('') + 'zoho_detail = 1 WHERE mobile = ?', ...cols.map((k) => v[k]), m);
    },
    // an invoice, quote or sales order that was added or changed
    syncDoc(contactId, d) {
      const c = get('SELECT mobile FROM customers WHERE zoho_id = ?', String(contactId || ''));
      if (!c || !d.number) return false;
      run('INSERT OR REPLACE INTO zoho_docs (customer_mobile, kind, number, date, due_date, expiry, total, balance, status, synced_at, synced_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        c.mobile, d.kind, clean(d.number, 40), d.date || null, d.dueDate || null, d.expiry || null, Number(d.total) || 0, Number(d.balance) || 0, clean(d.status, 30), now(), 'sync');
      return true;
    },
    zohoDocs(m0) {
      const rows = all('SELECT kind, number, date, due_date AS dueDate, expiry, total, balance, status FROM zoho_docs WHERE customer_mobile = ? ORDER BY date DESC, number DESC', mobile(m0)).map(plain);
      const of = (kind) => rows.filter((r) => r.kind === kind);
      return { invoices: of('invoice'), quotes: of('quote'), orders: of('order') };
    },
    setting: (key) => { const r = get('SELECT value FROM settings WHERE key = ?', key); return r ? r.value : ''; },
    setSetting: (key, value) => run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value)),
    // other people at the customer's company (a buyer, an engineer, accounts...), each with their own mobile number
    saveContact(m0, input, by) {
      const m = mobile(m0), c = m && get('SELECT name FROM customers WHERE mobile = ?', m);
      if (!c) return { error: 'No customer with that mobile number', status: 404 };
      const cm = mobile(input.mobile); if (!cm) return { error: 'The contact needs a valid 10-digit mobile number (in "contact_mobile")' };
      const name = clean(input.name, 100); const old = get('SELECT * FROM customer_contacts WHERE customer_mobile = ? AND mobile = ?', m, cm);
      if (!name && !old) return { error: 'The contact needs a name' };
      const f = { name: name || old.name, role: input.role != null && clean(input.role, 60) ? clean(input.role, 60) : (old ? old.role : ''), email: input.email != null && clean(input.email, 100) ? clean(input.email, 100) : (old ? old.email : ''), notes: input.notes != null && clean(input.notes, 300) ? clean(input.notes, 300) : (old ? old.notes : '') };
      if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) return { error: 'That email does not look right' };
      if (old) run('UPDATE customer_contacts SET name = ?, role = ?, email = ?, notes = ? WHERE customer_mobile = ? AND mobile = ?', f.name, f.role, f.email, f.notes, m, cm);
      else run('INSERT INTO customer_contacts (customer_mobile, mobile, name, role, email, notes, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', m, cm, f.name, f.role, f.email, f.notes, by, now());
      audit(by, (old ? 'Updated' : 'Added') + ' contact ' + f.name + ' at ' + c.name);
      return { contact: { mobile: cm, ...f }, created: !old };
    },
    removeContact(m0, cm0, by) {
      const m = mobile(m0), cm = mobile(cm0), old = m && cm && get('SELECT name FROM customer_contacts WHERE customer_mobile = ? AND mobile = ?', m, cm);
      if (!old) return { error: 'Contact not found', status: 404 };
      run('DELETE FROM customer_contacts WHERE customer_mobile = ? AND mobile = ?', m, cm); audit(by, 'DELETED contact ' + old.name);
      return { ok: true };
    },
    // permanent: the customer, their history and their files. Only the admin route calls this, after a typed confirmation.
    deleteCustomer(m0, by) {
      const m = mobile(m0), c = m && get('SELECT name FROM customers WHERE mobile = ?', m);
      if (!c) return { error: 'Customer not found', status: 404 };
      const files = all('SELECT id FROM files WHERE customer_mobile = ?', m), n = get('SELECT COUNT(*) AS n FROM interactions WHERE customer_mobile = ?', m).n;
      tx(() => { run('DELETE FROM customer_contacts WHERE customer_mobile = ?', m); run('DELETE FROM zoho_docs WHERE customer_mobile = ?', m); run('DELETE FROM files WHERE customer_mobile = ?', m); run('DELETE FROM interactions WHERE customer_mobile = ?', m); run('DELETE FROM customers WHERE mobile = ?', m); });
      for (const f of files) { try { fs.unlinkSync(path.join(dataDir, 'files', f.id)); } catch (e) { /* already gone */ } }
      audit(by, 'DELETED customer ' + c.name + ' (' + m + ') with ' + n + ' interaction' + (n === 1 ? '' : 's') + ' and ' + files.length + ' file' + (files.length === 1 ? '' : 's'));
      return { ok: true, name: c.name, interactions: n, files: files.length };
    },
    // customers whose latest log entry asked for a follow-up on or before the given day
    followUps(upTo) {
      return all("SELECT c.mobile, c.name, c.company, i.type, i.summary, i.next_date, m.name AS by_name FROM customers c JOIN interactions i ON i.id = (SELECT id FROM interactions WHERE customer_mobile = c.mobile ORDER BY at DESC, rowid DESC LIMIT 1) LEFT JOIN members m ON m.id = i.by_member WHERE i.next_date IS NOT NULL AND i.next_date <= ? ORDER BY i.next_date", upTo).map(plain);
    },
    file: (fid) => plain(get('SELECT * FROM files WHERE id = ?', fid)),
    filePath: (fid) => (/^[0-9a-f-]{36}$/.test(fid) ? path.join(dataDir, 'files', fid) : null),

  };
  return repo;
};
module.exports.mobile = mobile;
module.exports.ENUMS = { SOURCES, BUYER_TYPES, BUSINESSES, URGENCY, TYPES };

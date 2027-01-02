// The CRM's own, read-only connection to Zoho Books. The admin creates an app at api-console.zoho.in, types its client id and
// secret on the Zoho page of the CRM and approves once; Zoho gives back a refresh token that is kept in the CRM database.
// refresh(mobile) then reads one customer's address, invoices, quotes and sales orders. Nothing is ever written to Zoho.
'use strict';

const SCOPES = ['contacts', 'invoices', 'estimates', 'salesorders', 'settings', 'bills'].map((s) => 'ZohoBooks.' + s + '.READ').join(',');
const NOT_CONNECTED = 'The CRM is not connected to Zoho Books yet. The admin connects it once, on the Zoho page of the CRM.';
const digits = (v) => String(v || '').replace(/\D/g, '').slice(-10);
const invoiceDoc = (d) => ({ kind: 'invoice', number: d.invoice_number, date: d.date, dueDate: d.due_date, total: d.total, balance: d.balance, status: d.status });
const quoteDoc = (d) => ({ kind: 'quote', number: d.estimate_number, date: d.date, expiry: d.expiry_date, total: d.total, status: d.status });
const orderDoc = (d) => ({ kind: 'order', number: d.salesorder_number, date: d.date, total: d.total, status: d.status });
// Zoho allows about 100 requests a minute, so a long list of addresses is read at a steady pace
const ADDRESS_GAP_MS = 650;

function createZoho(repo, { fetchFn = fetch, dc = 'in', gap = ADDRESS_GAP_MS, storeDomain = 'armabhika.zohoecommerce.in' } = {}) {
  const accounts = 'https://accounts.zoho.' + dc, api = 'https://www.zohoapis.' + dc + '/books/v3';
  let access = null; // { token, until }

  const status = () => ({ connected: !!repo.setting('zoho_refresh'), clientId: repo.setting('zoho_client_id'), organization: repo.setting('zoho_org_name') });

  async function token(params) {
    const res = await fetchFn(accounts + '/oauth/v2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: repo.setting('zoho_client_id'), client_secret: repo.setting('zoho_client_secret'), ...params }).toString() });
    const j = await res.json().catch(() => ({}));
    if (!j.access_token) throw new Error('Zoho refused the sign-in (' + (j.error || res.status) + '). Connect Zoho again from the Zoho page.');
    access = { token: j.access_token, until: Date.now() + (Number(j.expires_in || 3600) - 60) * 1000 };
    return j;
  }

  async function get(path, query = {}) {
    if (!access || access.until < Date.now()) await token({ grant_type: 'refresh_token', refresh_token: repo.setting('zoho_refresh') });
    const org = repo.setting('zoho_org_id');
    const res = await fetchFn(api + path + '?' + new URLSearchParams({ ...(org ? { organization_id: org } : {}), ...query }), { headers: { Authorization: 'Zoho-oauthtoken ' + access.token } });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.code !== 0) throw Object.assign(new Error('Zoho Books: ' + (j.message || 'error ' + res.status)), { limited: res.status === 429 });
    return j;
  }
  async function all(path, key, query, pages = 25) {
    const out = [];
    for (let page = 1; page <= pages; page++) {
      const j = await get(path, { ...query, page, per_page: 200 });
      out.push(...(j[key] || []));
      if (!j.page_context || !j.page_context.has_more_page) break;
    }
    return out;
  }

  // Zoho Books items have no category. Zoho Commerce's own store feed (public, no sign-in) has the categories and the SKUs in each.
  async function storeList(path, key) {
    const out = [];
    for (let page = 1; page <= 30; page++) {
      const res = await fetchFn('https://commerce.zoho.' + dc + '/storefront/api/v1/' + path + '?page_number=' + page, { headers: { 'domain-name': storeDomain } });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j || String(j.status_code) !== '0') throw new Error('Zoho Commerce did not answer');
      const rows = (j.payload && j.payload[key]) || [];
      out.push(...rows);
      if (!rows.length || !(j.payload.pagination && j.payload.pagination.has_more_page)) break;
    }
    return out;
  }
  // the categories in the shop's order (each parent followed by the ones under it), with the SKUs that sit in them
  async function categories() {
    const tree = await storeList('categories', 'categories'), products = await storeList('products', 'products'), list = [], byId = new Map();
    const walk = (nodes, parent) => [...(nodes || [])].sort((a, b) => (a.sibling_order || 0) - (b.sibling_order || 0)).forEach((c) => {
      const entry = { name: c.name, Parent: parent, products: [] };
      byId.set(String(c.category_id), entry); list.push(entry);
      walk(c.sub_categories, c.name);
    });
    walk(tree, '');
    for (const p of products) { const entry = byId.get(String(p.category_id)); if (entry) for (const v of p.variants || []) entry.products.push({ SKU: v.sku }); }
    return list;
  }

  // step 1: keep the app's keys and give back the address where the admin approves
  function begin({ clientId, clientSecret, redirectUri, state }) {
    repo.setSetting('zoho_client_id', clientId); repo.setSetting('zoho_client_secret', clientSecret);
    return accounts + '/oauth/v2/auth?' + new URLSearchParams({ scope: SCOPES, client_id: clientId, response_type: 'code', access_type: 'offline', prompt: 'consent', redirect_uri: redirectUri, state });
  }
  // step 2: Zoho sent the admin back with a code
  async function finish({ code, redirectUri }) {
    const j = await token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
    if (!j.refresh_token) throw new Error('Zoho did not give a lasting token. Connect again.');
    repo.setSetting('zoho_refresh', j.refresh_token); repo.setSetting('zoho_org_id', ''); repo.setSetting('zoho_org_name', '');
    for (const n of ['contacts', 'invoices', 'estimates', 'salesorders']) repo.setSetting('sync_' + n, '');
    const orgs = (await get('/organizations')).organizations || [];
    const org = orgs.find((o) => o.is_default_org) || orgs[0];
    if (!org) throw new Error('That Zoho login has no Books organisation.');
    repo.setSetting('zoho_org_id', org.organization_id); repo.setSetting('zoho_org_name', org.name);
    return org.name;
  }
  function disconnect() { for (const k of ['zoho_refresh', 'zoho_org_id', 'zoho_org_name', 'zoho_client_secret']) repo.setSetting(k, ''); access = null; }

  // a Books contact is this customer only if the same mobile number is really on it (or on one of its people)
  const hasMobile = (c, m) => [c.mobile, c.phone, c.billing_address && c.billing_address.phone, ...(c.contact_persons || []).flatMap((p) => [p.mobile, p.phone])].some((v) => digits(v) === m);

  async function findContact(customer) {
    const m = customer.mobile, tried = new Set();
    const check = async (id) => {
      if (!id || tried.has(id)) return null;
      tried.add(id);
      const c = (await get('/contacts/' + encodeURIComponent(id))).contact;
      return c && c.contact_type !== 'vendor' && hasMobile(c, m) ? c : null;
    };
    if (customer.zoho_id) { try { const c = await check(customer.zoho_id); if (c) return c; } catch (e) { /* that contact is gone: search again */ } }
    // by number first; numbers typed with spaces do not match a search, so then by the names we know
    const searches = [{ phone_contains: m }, { search_text: m }, ...[customer.zoho_contact, customer.company, customer.name].filter(Boolean).map((n) => ({ search_text: n.slice(0, 100) }))];
    for (const q of searches) {
      const found = (await get('/contacts', { ...q, per_page: 10 })).contacts || [];
      for (const f of found.slice(0, 5)) { const c = await check(f.contact_id); if (c) return c; }
    }
    return null;
  }

  async function refresh(mobile, by) {
    const customer = repo.customer(mobile);
    if (!customer) return { error: 'No customer with that mobile number', status: 404 };
    if (!status().connected) return { error: NOT_CONNECTED };
    try {
      const c = await findContact(customer);
      if (!c) { repo.notInZoho(customer.mobile, by); return { found: false }; }
      const q = { customer_id: c.contact_id };
      const [invoices, quotes, orders] = [await all('/invoices', 'invoices', q), await all('/estimates', 'estimates', q), await all('/salesorders', 'salesorders', q)];
      const docs = [...invoices.map(invoiceDoc), ...quotes.map(quoteDoc), ...orders.map(orderDoc)].filter((d) => d.number);
      const a = c.billing_address || {}, pin = String(a.zip || '').replace(/\s/g, '');
      const fields = { company: c.company_name, email: c.email, gstin: c.gst_no, address: [a.address, a.street2].filter(Boolean).join(', '), city: a.city, state: a.state, pincode: /^\d{6}$/.test(pin) ? pin : '' };
      const r = repo.saveZoho(customer.mobile, { contactId: c.contact_id, contactName: c.contact_name, fields, docs }, by);
      return r.error ? r : { found: true, contact: c.contact_name, changed: r.changed, invoices: invoices.length, quotes: quotes.length, orders: orders.length };
    } catch (e) {
      return { error: String(e.message || e).slice(0, 300), status: 502 }; // nothing was saved
    }
  }

  // ---- when someone presses Refresh: bring in what was added or changed in Zoho since the last time ----
  let progress = { running: false, percent: 0, step: '' };
  async function changed(path, key, name, query = {}) {
    const since = repo.setting('sync_' + name);
    const rows = await all(path, key, { ...query, ...(since ? { last_modified_time: since } : {}) }, 100);
    let newest = since;
    for (const r of rows) if (r.last_modified_time && (!newest || Date.parse(r.last_modified_time) > Date.parse(newest))) newest = r.last_modified_time;
    return { rows: since ? rows.filter((r) => !r.last_modified_time || Date.parse(r.last_modified_time) > Date.parse(since)) : rows, done: () => { if (newest) repo.setSetting('sync_' + name, newest); } };
  }
  async function sync() {
    if (progress.running) return null;
    if (!status().connected) return { error: NOT_CONNECTED };
    const at = (percent, step) => { progress = { running: true, percent: Math.round(percent), step }; };
    at(0, 'Reading customers');
    const out = { at: new Date().toISOString(), added: 0, updated: 0, skipped: 0, documents: 0, addresses: 0 };
    try {
      // the four lists are the first 40 per cent, the addresses the other 60
      const contacts = await changed('/contacts', 'contacts', 'contacts', { contact_type: 'customer' });
      for (const c of contacts.rows) if (c.contact_type !== 'vendor') out[repo.syncContact(c)]++;
      contacts.done();
      let step = 1;
      for (const [path, key, name, as, label] of [['/invoices', 'invoices', 'invoices', invoiceDoc, 'invoices'], ['/estimates', 'estimates', 'estimates', quoteDoc, 'quotes'], ['/salesorders', 'salesorders', 'salesorders', orderDoc, 'sales orders']]) {
        at(10 * step++, 'Reading ' + label);
        const list = await changed(path, key, name);
        for (const d of list.rows) if (repo.syncDoc(d.customer_id, as(d))) out.documents++;
        list.done();
      }
      const todo = repo.needAddress(100000);
      for (let i = 0; i < todo.length; i++) {
        at(40 + (60 * i) / todo.length, 'Reading addresses ' + (i + 1) + ' of ' + todo.length);
        if (i && gap) await new Promise((r) => setTimeout(r, gap));
        try { repo.setAddress(todo[i].mobile, (await get('/contacts/' + encodeURIComponent(todo[i].zoho_id))).contact.billing_address); out.addresses++; } catch (e) { if (e.limited) throw e; repo.setAddress(todo[i].mobile); }
      }
    } catch (e) {
      out.error = String(e.message || e).slice(0, 300);
    }
    repo.setSetting('sync_status', JSON.stringify(out));
    progress = { running: false, percent: out.error ? progress.percent : 100, step: '' };
    return out;
  }
  const lastSync = () => { try { return JSON.parse(repo.setting('sync_status')); } catch (e) { return null; } };
  const syncState = () => ({ ...progress, connected: status().connected, last: lastSync() });

  // one invoice, quote or sales order with its lines, read from Zoho when someone opens it
  const KINDS = { invoice: ['invoices', 'invoice', 'invoice_number'], quote: ['estimates', 'estimate', 'estimate_number'], order: ['salesorders', 'salesorder', 'salesorder_number'] };
  async function detail(customerMobile, kind, number) {
    if (!status().connected) return { error: NOT_CONNECTED };
    const c = repo.customer(customerMobile);
    const docs = c && repo.zohoDocs(c.mobile);
    // only documents already listed under this customer can be opened
    if (!KINDS[kind] || !docs || !docs[kind + 's'].some((d) => d.number === number)) return { error: 'Document not found', status: 404 };
    const [path, one, field] = KINDS[kind];
    try {
      const hit = ((await get('/' + path, { [field]: number }))[path] || []).find((d) => d[field] === number);
      if (!hit) return { error: number + ' is no longer in Zoho Books. Press Refresh from Zoho.', status: 404 };
      const d = (await get('/' + path + '/' + encodeURIComponent(hit[one + '_id'])))[one];
      return {
        number, date: d.date, status: d.status,
        items: (d.line_items || []).map((l) => ({ name: l.name || '', description: l.description || '', quantity: Number(l.quantity) || 0, unit: l.unit || '', rate: Number(l.rate) || 0, total: Number(l.item_total) || 0 })),
        sub_total: Number(d.sub_total) || 0, tax: Number(d.tax_total) || 0, shipping: Number(d.shipping_charge) || 0, adjustment: Number(d.adjustment) || 0, discount: Number(d.discount_total) || 0, total: Number(d.total) || 0,
        notes: String(d.notes || ''),
      };
    } catch (e) {
      return { error: String(e.message || e).slice(0, 300), status: 502 };
    }
  }

  // ---------- the Battery Planner: items, stock and purchase bills ----------
  let planner = { running: false, percent: 0, step: '' };
  async function pullPlanner(store) {
    if (planner.running) return { error: 'A planner refresh is already running' };
    if (!status().connected) return { error: NOT_CONNECTED };
    const at = (percent, step) => { planner = { running: true, percent: Math.round(percent), step }; };
    const out = { at: new Date().toISOString(), items: 0, bills: 0, bill_lines: 0 };
    try {
      at(0, 'Reading items and stock');
      const items = await all('/items', 'items', { filter_by: 'Status.Active' }, 100);
      for (const i of items) store.upsertItem(i);
      store.keepItems(items.map((i) => i.item_id));
      out.items = items.length;
      // minimum order quantity and cost price of the items in use
      const linked = store.linkedItems();
      for (let i = 0; i < linked.length; i++) {
        at(5 + (15 * i) / linked.length, 'Reading item ' + (i + 1) + ' of ' + linked.length);
        if (i && gap) await new Promise((r) => setTimeout(r, gap));
        try { store.saveItemFull((await get('/items/' + encodeURIComponent(linked[i]))).item); } catch (e) { out.items_error = 'Some items could not be read in full; their earlier MOQ is kept.'; }
      }
      try {
        store.saveCollections((await storeList('collections', 'collections')).map((c) => ({ id: c.collection_id || c.id, name: c.name })));
      } catch (e) { out.collections_error = 'Collections could not be read from Zoho Commerce; the earlier ones are kept.'; }
      // categories are read from Zoho Commerce each time; if it does not answer, the last ones are kept
      try {
        const list = await categories();
        if (!list.some((c) => c.products.length)) throw new Error('no categories');
        store.saveCategories(list);
      } catch (e) { out.categories_error = 'Categories could not be read from Zoho Commerce; the earlier ones are kept.'; }
      try {
        at(20, 'Reading purchase bills');
        const bills = await all('/bills', 'bills', {}, 100);
        store.keepBills(bills.map((b) => b.bill_id));
        const todo = bills.filter((b) => !store.billSeen(b));
        for (let i = 0; i < todo.length; i++) {
          at(20 + (80 * i) / todo.length, 'Reading bill ' + (i + 1) + ' of ' + todo.length);
          if (i && gap) await new Promise((r) => setTimeout(r, gap));
          out.bill_lines += store.saveBill((await get('/bills/' + encodeURIComponent(todo[i].bill_id))).bill);
          store.markBill(todo[i]);
          out.bills++;
        }
      } catch (e) {
        out.bills_error = /not authorized/i.test(e.message) ? 'Zoho has not allowed the CRM to read bills yet. The admin approves it once: Settings, Zoho Books, Approve again.' : String(e.message || e).slice(0, 300);
      }
    } catch (e) {
      out.error = String(e.message || e).slice(0, 300);
    }
    repo.setSetting('planner_status', JSON.stringify(out));
    planner = { running: false, percent: out.error ? planner.percent : 100, step: '' };
    return out;
  }
  const plannerState = () => { let last = null; try { last = JSON.parse(repo.setting('planner_status')); } catch (e) { /* never run */ } return { ...planner, connected: status().connected, last }; };

  // approve again with the keys already saved, for when the CRM needs to read something new
  function reapprove({ redirectUri, state }) {
    const clientId = repo.setting('zoho_client_id'), clientSecret = repo.setting('zoho_client_secret');
    return clientId && clientSecret ? begin({ clientId, clientSecret, redirectUri, state }) : null;
  }

  return { pullPlanner, plannerState, reapprove, detail, status, begin, finish, disconnect, refresh, sync, syncState, lastSync };
}

module.exports = { createZoho, SCOPES };

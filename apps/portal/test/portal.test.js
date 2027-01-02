'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createApp } = require('../app');

function client(base) {
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, redirect: 'manual', headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const set = res.headers.getSetCookie();
    if (set.length) { const c = set[0].split(';')[0]; cookie = c.endsWith('=') ? '' : c; }
    const type = res.headers.get('content-type') || '';
    return { status: res.status, data: type.includes('json') ? await res.json() : await res.text(), location: res.headers.get('location') };
  };
  return { get: (u) => call('GET', u), post: (u, b) => call('POST', u, b === undefined ? {} : b), del: (u, b) => call('DELETE', u, b || {}) };
}

// a pretend Zoho Books with one customer contact (mobile typed with spaces), and a vendor on another number
function zohoBooks() {
  const item = (item_id, sku, name, stock, extra = {}) => ({ item_id, sku, name, unit: 'pcs', stock_on_hand: stock, rate: 10, ...extra });
  const bill = (bill_id, vendor_name, date, rows) => ({ bill_id, bill_number: bill_id.toUpperCase(), vendor_id: 'v-' + vendor_name, vendor_name, date, status: 'open', last_modified_time: date, line_items: rows.map(([item_id, quantity, rate], n) => ({ line_item_id: bill_id + n, item_id, quantity, rate })) });
  const state = { noBills: false,
    items: [item('i-cell', 'CEL-1', 'Cell 6Ah', 1000, { rate: 175 }), item('i-pcell', 'PCEL-1', 'Cell 6Ah premium', 560, { rate: 210 }), item('i-pla', 'PG7-PLA', 'Gland plastic', 150, { cf_sale_moq: 20 }), item('i-brs', 'PG7-BRS', 'Gland brass', 20)],
    bills: [bill('b1', 'ARB', '2026-11-01', [['i-cell', 100, 153]]), bill('b2', 'ARB', '2026-12-01', [['i-cell', 100, 150]]), bill('b3', 'Sample Energy', '2026-12-05', [['i-cell', 200, 145]])],
    calls: [], failInvoices: false, contacts: [], invoices: [{ invoice_number: 'INV-1', date: '2026-11-01', due_date: '2026-11-15', total: 20000, balance: 5000, status: 'overdue' }] };
  const contact = { contact_id: 'z1', contact_name: 'Rao Traders', contact_type: 'customer', company_name: 'Rao Traders Pvt Ltd', email: 'rao@example.com', gst_no: '27ABCDE1234F1Z5', contact_persons: [{ mobile: '+91 98111 22233' }], billing_address: { address: '12 MG Road', street2: 'Camp', city: 'Pune', state: 'Maharashtra', zip: '411001' } };
  state.fetch = async (url, opts = {}) => {
    const u = new URL(url), reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    state.calls.push((opts.method || 'GET') + ' ' + u.pathname);
    if (u.pathname === '/oauth/v2/token') return reply({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
    const p = u.pathname.replace('/books/v3', ''), ok = (o) => reply({ code: 0, ...o });
    const store = (o) => reply({ status_code: '0', payload: { pagination: { has_more_page: false }, ...o } });
    if (u.pathname === '/storefront/api/v1/categories') return store({ categories: [{ category_id: 'c2', name: 'Glands', sibling_order: 2 }, { category_id: 'c1', name: 'Cells', sibling_order: 1 }] });
    if (u.pathname === '/storefront/api/v1/collections') return store({ collections: [{ collection_id: 'k1', name: '32700' }] });
    if (u.pathname === '/storefront/api/v1/products') return store({ products: [{ category_id: 'c1', variants: [{ sku: 'CEL-1' }] }, { category_id: 'c2', variants: [{ sku: 'PG7-PLA' }, { sku: 'PG7-BRS' }] }] });
    if (p.startsWith('/items/')) { const x = state.items.find((i) => i.item_id === p.slice(7)); return ok({ item: { ...x, purchase_rate: x.item_id === 'i-cell' ? 0 : 7, minimum_order_quantity: x.item_id === 'i-brs' ? 5 : '' } }); }
    if (p === '/items') return ok({ items: state.items, page_context: { has_more_page: false } });
    if (p === '/bills') return state.noBills ? reply({ code: 57, message: 'You are not authorized to perform this operation' }, 401) : ok({ bills: state.bills.map(({ line_items, ...b }) => b), page_context: { has_more_page: false } });
    if (p.startsWith('/bills/')) return ok({ bill: state.bills.find((b) => b.bill_id === p.slice(7)) });
    if (p === '/organizations') return ok({ organizations: [{ organization_id: '60001', name: 'Arambhika', is_default_org: true }] });
    if (p === '/invoices/i1') return ok({ invoice: { total: 118, sub_total: 100, tax_total: 18, line_items: [{ name: 'Nickel strip', quantity: 5, unit: 'kg', rate: 20, item_total: 100 }] } });
    if (p === '/contacts') return ok({ contacts: u.searchParams.get('search_text') === 'Mr Rao' ? [{ contact_id: 'z1' }] : u.searchParams.get('contact_type') === 'customer' && !u.searchParams.get('phone_contains') && !u.searchParams.get('search_text') ? state.contacts : [], page_context: { has_more_page: false } });
    if (p === '/contacts/z1') return ok({ contact });
    if (p === '/invoices') return state.failInvoices ? reply({ code: 57, message: 'You are not authorized' }, 401) : ok({ invoices: state.invoices, page_context: { has_more_page: false } });
    if (p === '/estimates') return ok({ estimates: [{ estimate_number: 'EST-1', date: '2026-12-01', expiry_date: '2027-01-01', total: 8000, status: 'accepted' }] });
    if (p === '/salesorders') return ok({ salesorders: [{ salesorder_number: 'SO-1', date: '2026-12-02', total: 8000, status: 'open' }] });
    return reply({ code: 1, message: 'unknown ' + p }, 404);
  };
  return state;
}

async function boot({ dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-')), zoho = zohoBooks() } = {}) {
  const app = createApp({ dataDir: dir, adminPassword: 'admin-secret-1', sessionSecret: 'test-secret', fetchFn: zoho.fetch, zohoGap: 0 });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const admin = client(base);
  await admin.post('/api/auth/login', { username: 'admin', password: 'admin-secret-1' });
  return { app, base, admin, zoho, dir, stop: () => new Promise((r) => server.close(() => { app.repo.close(); r(); })) };
}

// sign in the way a Claude app does, and return a function that calls a tool
async function claude(s, username, password) {
  const redirect = 'https://claude.ai/api/mcp/auth_callback';
  const reg = await (await fetch(s.base + '/oauth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect] }) })).json();
  const verifier = 'v'.repeat(50), challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const form = (url, o) => fetch(s.base + url, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });
  const signed = await form('/oauth/authorize', { client_id: reg.client_id, redirect_uri: redirect, state: 'x', code_challenge: challenge, username, password });
  assert.equal(signed.status, 302);
  const code = new URL(signed.headers.get('location')).searchParams.get('code');
  const tok = await (await form('/oauth/token', { grant_type: 'authorization_code', code, client_id: reg.client_id, redirect_uri: redirect, code_verifier: verifier })).json();
  const rpc = async (method, params) => (await fetch(s.base + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok.access_token }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
  const tool = async (name, args) => { const r = (await rpc('tools/call', { name, arguments: args })).result; const t = r.content[0].text; return r.isError ? { error: t } : JSON.parse(t); };
  return { rpc, tool };
}

const member = (s) => s.app.repo.createMember({ name: 'Vikas', username: 'vikas', password: 'vikas-pass-1234' }).member;
const connectZoho = async (s) => {
  const url = new URL((await s.admin.post('/api/zoho/connect', { clientId: '1000.ABCDEFGHIJ', clientSecret: 'abcdef0123456789' })).data.url);
  assert.equal(url.host, 'accounts.zoho.in'); assert.ok(!url.searchParams.get('scope').includes('CREATE'));
  const back = await s.admin.get('/zoho/callback?code=abc&state=' + encodeURIComponent(url.searchParams.get('state')));
  assert.match(decodeURIComponent(back.location), /Connected to Arambhika/);
};

describe('crm', () => {
  test('sign-in is required; only the admin manages Zoho; the removed parts are gone', async () => {
    const s = await boot();
    try {
      member(s);
      const anon = client(s.base), vikas = client(s.base);
      assert.equal((await anon.get('/api/customers')).status, 401);
      await vikas.post('/api/auth/login', { username: 'vikas', password: 'vikas-pass-1234' });
      assert.equal((await vikas.get('/api/zoho')).status, 403);
      assert.equal((await vikas.get('/zoho/callback?code=a')).status, 403);
      for (const u of ['/api/members', '/api/vendors', '/api/items', '/api/uploads', '/api/people']) assert.equal((await s.admin.get(u)).status, 404, u);
      for (const u of ['/mcp/u/vikas', '/mcp/v2']) assert.equal((await s.admin.post(u, {})).status, 404, u);
      assert.equal((await anon.post('/mcp', {})).status, 401);
      const bad = await s.admin.get('/zoho/callback?code=abc&state=999999999999999.forged');
      assert.match(decodeURIComponent(bad.location), /expired/);
    } finally { await s.stop(); }
  });

  test('Claude signs in at the one address, adds a customer and a log entry, and refreshes from Zoho', async () => {
    const s = await boot();
    try {
      member(s);
      const c = await claude(s, 'vikas', 'vikas-pass-1234');
      const names = (await c.rpc('tools/list')).result.tools.map((t) => t.name);
      assert.deepEqual(names, ['who_am_i', 'search_customers', 'get_customer', 'refresh_from_zoho', 'add_customer', 'update_customer', 'save_customer_contact', 'add_log', 'follow_ups', 'planner_refresh', 'find_zoho', 'save_battery', 'save_part', 'link_sku', 'save_purchaser', 'save_quote', 'save_item_details', 'get_battery', 'item_history', 'order_plan', 'trading_stock', 'remove_planner_entry']);
      assert.equal((await c.tool('add_customer', { mobile: '+91 98111-22233', name: 'Mr Rao', looking_for: 'nickel strip' })).saved, true);
      assert.match((await c.tool('add_customer', { mobile: '9811122233', name: 'Again' })).error, /already exists/);
      assert.equal((await c.tool('add_log', { mobile: '9811122233', summary: 'Wants a callback', next_date: '2020-01-01' })).type, 'note');
      assert.equal((await c.tool('follow_ups', {}))[0].by, 'Vikas');
      assert.match((await c.tool('refresh_from_zoho', { mobile: '9811122233' })).error, /not connected/);

      await connectZoho(s);
      const r = await c.tool('refresh_from_zoho', { mobile: '9811122233' });
      assert.deepEqual([r.found, r.invoices.length, r.quotes.length, r.orders.length], [true, 1, 1, 1]);
      assert.equal(r.customer.address, '12 MG Road, Camp'); assert.equal(r.customer.city, 'Pune'); assert.equal(r.customer.gstin, '27ABCDE1234F1Z5');
      assert.equal(r.customer.name, 'Mr Rao', 'the contact person name is kept');

      s.zoho.invoices = [];
      await c.tool('refresh_from_zoho', { mobile: '9811122233' });
      let got = await c.tool('get_customer', { mobile: '9811122233' });
      assert.equal(got.invoices.length, 0, 'what Zoho no longer lists disappears'); assert.equal(got.quotes.length, 1); assert.equal(got.log.length, 1);

      s.zoho.failInvoices = true;
      assert.match((await c.tool('refresh_from_zoho', { mobile: '9811122233' })).error, /not authorized/);
      got = await c.tool('get_customer', { mobile: '9811122233' });
      assert.equal(got.quotes.length, 1, 'a failed refresh changes nothing');

      await c.tool('add_customer', { mobile: '9000000001', name: 'Nobody' });
      assert.equal((await c.tool('refresh_from_zoho', { mobile: '9000000001' })).found, false);
      assert.ok(s.zoho.calls.every((x) => x.startsWith('GET ') || x === 'POST /oauth/v2/token'), 'nothing is ever written to Zoho');

      // the web page: the admin can refresh too, and sees the same documents
      s.zoho.failInvoices = false;
      assert.equal((await s.admin.post('/api/customers/9811122233/refresh')).status, 200);
      const page = (await s.admin.get('/api/customers/9811122233')).data;
      assert.equal(page.docs.quotes[0].number, 'EST-1'); assert.equal(page.zoho, true);
      assert.equal((await s.admin.del('/api/customers/9811122233', { confirm: '9811122233' })).status, 200);
    } finally { await s.stop(); }
  });

  test('Refresh adds new customers from Zoho, fills their address and brings their documents, once', async () => {
    const s = await boot();
    try {
      assert.match((await s.app.zoho.sync()).error, /not connected/);
      assert.equal((await s.admin.post('/api/sync')).status, 400);
      await connectZoho(s);
      const at = '2026-12-30T10:00:00+0530';
      s.zoho.contacts = [{ contact_id: 'z1', contact_name: 'Rao Traders', contact_type: 'customer', mobile: '98111 22233', company_name: 'Rao Traders Pvt Ltd', last_modified_time: at }, { contact_id: 'z2', contact_name: 'No Phone', contact_type: 'customer', last_modified_time: at }];
      s.zoho.invoices = [{ customer_id: 'z1', invoice_number: 'INV-1', date: '2026-12-30', total: 100, balance: 100, status: 'sent', last_modified_time: at }, { customer_id: 'unknown', invoice_number: 'INV-2', last_modified_time: at }];
      const r = await s.app.zoho.sync();
      assert.deepEqual([r.added, r.skipped, r.documents, r.addresses, r.error], [1, 1, 1, 1, undefined]);
      const c = s.app.repo.customer('9811122233');
      assert.equal(c.name, 'Rao Traders'); assert.equal(c.city, 'Pune'); assert.equal(s.app.repo.zohoDocs(c.mobile).invoices.length, 1);
      const again = await s.app.zoho.sync();
      assert.deepEqual([again.added, again.updated, again.documents, again.addresses], [0, 0, 0, 0], 'nothing changed, so nothing is read again');
      assert.equal(s.app.repo.setting('sync_invoices'), at);
      assert.equal((await s.admin.post('/api/sync')).status, 200);
      let state; do { state = (await s.admin.get('/api/sync')).data; } while (state.running);
      assert.equal(state.percent, 100);
      const open = (kind, n) => s.admin.get('/api/customers/9811122233/docs/' + kind + '?number=' + n);
      s.zoho.invoices = [{ invoice_id: 'i1', invoice_number: 'INV-1' }];
      const doc = (await open('invoice', 'INV-1')).data;
      assert.deepEqual(doc.items, [{ name: 'Nickel strip', description: '', quantity: 5, unit: 'kg', rate: 20, total: 100 }]);
      assert.equal(doc.total, 118);
      assert.equal((await open('invoice', 'INV-9')).status, 404, 'only documents listed under the customer');
      s.app.repo.syncContact({ contact_id: 'z3', contact_name: 'Aaron', mobile: '9000000002' });
      const order = async (qs) => (await s.admin.get('/api/customers?' + qs)).data.customers.map((x) => x.name);
      assert.deepEqual(await order('sort=name'), ['Aaron', 'Rao Traders']);
      assert.deepEqual(await order('sort=invoice'), ['Rao Traders', 'Aaron']);
      assert.deepEqual(await order('sort=due'), ['Rao Traders', 'Aaron']);
      assert.deepEqual(await order('sort=name&q=aaron'), ['Aaron'], 'sorting keeps the filters');
    } finally { await s.stop(); }
  });

  test('a database from the fuller portal keeps customers, logs and Zoho documents; suppliers, uploads and baskets are deleted', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-'));
    let s = await boot({ dir });
    const m = member(s);
    s.app.repo.addCustomer({ mobile: '9811122233', name: 'Mr Rao' }, m.id);
    s.app.repo.addInteraction({ mobile: '9811122233', type: 'call', summary: 'Hello' }, m.id);
    const db = s.app.repo.db;
    db.exec('ALTER TABLE members ADD COLUMN key_hash TEXT; ALTER TABLE members ADD COLUMN key_created_at TEXT;');
    db.exec("CREATE TABLE vendors (mobile TEXT); CREATE TABLE attachments (id TEXT); CREATE TABLE up_files (id TEXT); INSERT INTO attachments VALUES ('att1');");
    db.exec('CREATE TABLE books_docs (customer_mobile TEXT, kind TEXT, number TEXT, date TEXT, due_date TEXT, expiry TEXT, total REAL, balance REAL, status TEXT, synced_at TEXT, synced_by TEXT)');
    db.exec("INSERT INTO books_docs VALUES ('9811122233', 'invoice', 'INV-9', '2026-01-01', NULL, NULL, 10, 0, 'paid', 'x', 'y'); UPDATE members SET key_hash = 'k';");
    db.prepare('UPDATE customers SET owner_id = ?').run(m.id);
    fs.writeFileSync(path.join(dir, 'files', 'att1'), 'x');
    fs.mkdirSync(path.join(dir, 'uploads'), { recursive: true }); fs.writeFileSync(path.join(dir, 'uploads', 'u1'), 'x');
    await s.stop();

    s = await boot({ dir });
    try {
      const tables = s.app.repo.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
      for (const t of ['vendors', 'attachments', 'up_files', 'books_docs']) assert.ok(!tables.includes(t), t);
      const c = s.app.repo.customer('9811122233');
      assert.equal(c.owner_id, null); assert.equal(c.interactions.length, 1);
      assert.equal(s.app.repo.zohoDocs('9811122233').invoices[0].number, 'INV-9');
      assert.equal(s.app.repo.db.prepare('SELECT key_hash FROM members').get().key_hash, null);
      assert.ok(!fs.existsSync(path.join(dir, 'uploads'))); assert.ok(!fs.existsSync(path.join(dir, 'files', 'att1')));
      assert.equal(s.app.repo.login('vikas', 'vikas-pass-1234').name, 'Vikas');
    } finally { await s.stop(); }
  });

  test('the admin can connect Claude with the admin password, and what it saves is named Admin', async () => {
    const s = await boot();
    try {
      const c = await claude(s, 'admin', 'admin-secret-1');
      assert.equal((await c.tool('who_am_i', {})).name, 'Admin');
      assert.equal((await c.tool('add_customer', { mobile: '9811122233', name: 'Mr Rao' })).saved, true);
      assert.equal((await c.tool('add_log', { mobile: '9811122233', summary: 'Called' })).type, 'note');
      assert.equal(s.app.repo.login('admin', 'none'), null, 'the stored row has no password of its own');
    } finally { await s.stop(); }
  });

  test('Battery Planner: Claude builds a battery from Zoho items; packs, lot, order plan, spare stock and CSV follow', async () => {
    const s = await boot();
    try {
      member(s);
      const c = await claude(s, 'vikas', 'vikas-pass-1234');
      await connectZoho(s);
      s.zoho.noBills = true;
      const first = await c.tool('planner_refresh', {});
      assert.equal(first.items, 4); assert.match(first.bills_error, /Approve again/);
      s.zoho.noBills = false;
      const r = await c.tool('planner_refresh', {});
      assert.deepEqual([r.bills, r.bill_lines], [3, 3]);
      assert.equal((await c.tool('planner_refresh', {})).bills, 0, 'unchanged bills are not read again');

      assert.equal((await c.tool('save_battery', { name: 'P40', target_packs: 100, premium_percent: 60 })).created, true);
      assert.match((await c.tool('save_part', { battery: 'P40', part: 'Cell', qty_per_battery: 10, general_sku: 'NOPE' })).error, /No Zoho item/);
      assert.equal((await c.tool('save_part', { battery: 'P40', part: 'Cell', qty_per_battery: 10, general_sku: 'CEL-1', premium_sku: 'PCEL-1' })).saved, true);
      assert.match((await c.tool('save_part', { battery: 'P40', part: 'Gland', qty_per_battery: 2, options: [{ material: 'Plastic', share_percent: 50 }, { material: 'Brass', share_percent: 30 }] })).error, /add up to 100/);
      const gland = await c.tool('save_part', { battery: 'P40', part: 'Gland', qty_per_battery: 2, options: [{ material: 'Plastic', share_percent: 60, general_sku: 'PG7-PLA' }, { material: 'Brass', share_percent: 30, general_sku: 'PG7-BRS' }, { material: 'Nickel', share_percent: 10 }] });
      assert.deepEqual(gland.orphans, ['Nickel']);
      assert.equal((await c.tool('save_quote', { purchaser: 'ARB', sku: 'PG7-BRS', price: 32, buy_moq: 50 })).saved, true);

      const boxed = await c.tool('save_quote', { purchaser: 'Box Seller', sku: 'PG7-BRS', price: 3000, unit: 'box', pieces_per_unit: 100 });
      assert.equal(boxed.price_per_piece, 30);
      const sup = (await c.tool('item_history', { sku: 'PG7-BRS' })).purchasers.find((x) => x.name === 'Box Seller');
      assert.deepEqual([sup.unit, sup.per, sup.price], ['box', 100, 30]);
      await c.tool('remove_planner_entry', { what: 'quote', purchaser: 'Box Seller', sku: 'PG7-BRS' });

      await c.tool('save_purchaser', { name: 'Sample Energy', benchmark: true });
      assert.equal((await c.tool('save_quote', { purchaser: 'arb', sku: 'PG7-PLA', price: 7 })).purchaser, 'Sample Energy', '"ARB" is whoever is marked as the benchmark');
      await c.tool('remove_planner_entry', { what: 'quote', purchaser: 'arb', sku: 'PG7-PLA' });
      await c.tool('save_purchaser', { name: 'ARB', benchmark: true });

      const [b] = await c.tool('get_battery', {});
      // cells: 1000 general + 560 premium at 10 each; brass: 20 at 0.6 each = 33 packs; plastic MOQ 20 at 2 per battery = lots of 10
      // nickel has no Zoho item, so no pack count is given while it is tracked
      assert.deepEqual([b.packs_standard, b.packs_premium_first, b.not_available], [null, null, ['Gland · Nickel']]);
      assert.equal(b.parts[0].options[0].category, 'Cells');
      // collection, name and info of a battery
      assert.match((await c.tool('save_battery', { name: 'P40', collection_name: 'Nope' })).error, /32700/);
      const id = (await s.admin.get('/api/planner')).data.batteries[0].id, url = '/api/planner/battery/' + id + '/details';
      const first1 = async () => (await s.admin.get('/api/planner')).data.batteries[0];
      assert.equal((await client(s.base).post(url, { name: 'X' })).status, 401);
      await s.admin.post(url, { collection: 'k1', info: '<b>note</b>', name: 'P40 new' });
      let now = await first1();
      assert.deepEqual([now.name, now.collection, now.info], ['P40 new', '32700', '<b>note</b>']);
      assert.equal((await s.admin.post(url, { name: '  ' })).status, 400);
      await s.admin.post(url, { collection: '', name: 'P40', info: '' });
      now = await first1();
      assert.deepEqual([now.name, now.collection, now.info], ['P40', '', '']);
      // items get their MOQ and cost once they are linked and read again
      await c.tool('planner_refresh', {});
      const full = (await s.admin.get('/api/planner')).data.items;
      const by = Object.fromEntries(Object.values(full).map((i) => [i.sku, i]));
      assert.deepEqual([by['PG7-BRS'].sale_moq, by['PG7-BRS'].cost, by['PG7-PLA'].sale_moq], [5, 7, 20]);
      assert.deepEqual([by['CEL-1'].cost, by['CEL-1'].cost_from_bill], [145, true], 'no cost price in Zoho: the last bill\'s price');
      const parts = (await s.admin.get('/api/planner')).data.batteries[0].parts;
      assert.equal((await client(s.base).post('/api/planner/part/' + parts[1].id, { tracked: false })).status, 401);
      await s.admin.post('/api/planner/part/' + parts[1].id, { tracked: false });
      const [cellsOnly] = await c.tool('get_battery', {});
      assert.deepEqual([cellsOnly.packs_standard, cellsOnly.parts[1].tracked], [100, false], 'an untracked part is left out');
      assert.equal((await c.tool('order_plan', { battery: 'P40', packs: 100 })).not_planned.length, 0);
      await s.admin.post('/api/planner/part/' + parts[1].id, { tracked: true });
      assert.equal(b.parts[1].options[2].general, 'ORPHAN'); assert.equal(b.collection, 'ORPHAN');

      const h = await c.tool('item_history', { sku: 'CEL-1' });
      assert.deepEqual(h.purchasers.map((p) => [p.name, p.price, p.previous, p.vs_benchmark]), [['ARB', 150, 153, null], ['Sample Energy', 145, null, -3.33]]);

      const plan = await c.tool('order_plan', { battery: 'P40', packs: 100, premium_percent: 60 });
      const cell = plan.order.find((x) => x.sku === 'CEL-1');
      assert.equal(plan.order.find((x) => x.sku === 'PG7-BRS').first.qty, 50, 'the buying minimum applies');
      assert.equal(cell, undefined, '400 general cells are needed and 1000 are there');
      assert.deepEqual([plan.order.find((x) => x.sku === 'PCEL-1').short, plan.not_planned[0].name], [40, 'Gland · Nickel']);

      const spare = await c.tool('trading_stock', {});
      assert.deepEqual(spare.map((x) => [x.sku, x.qty]), [['CEL-1', 600]], 'plastic has only 18 spare, under its sale MOQ of 20');

      const page = await s.admin.get('/api/planner');
      assert.equal((await client(s.base).get('/api/export/planner.csv')).status, 401);
      const csv = (await s.admin.get('/api/export/planner.csv')).data;
      assert.match(csv, /Battery,Status,Zoho collection/); assert.match(csv, /ORPHAN/); assert.match(csv, /Sample Energy,145,-3.33/);
      await c.tool('add_customer', { mobile: '9811122233', name: '=HYPERLINK("x")', city: 'Pune, East' });
      const customers = (await s.admin.get('/api/export/customers.csv')).data;
      assert.ok(customers.includes('9811122233,"\'=HYPERLINK(""x"")"'), 'a formula is not run by the spreadsheet');
      assert.ok(customers.includes('"Pune, East"'));

      // a day is kept and can be looked at later; live changes do not alter it
      const kept = s.app.snapshots.take('2026-12-31');
      await s.admin.post('/api/planner/battery/' + (await s.admin.get('/api/planner')).data.batteries[0].id + '/details', { name: 'P40 later' });
      assert.deepEqual((await s.admin.get('/api/snapshots')).data.days.map((d) => d.day), [kept]);
      assert.equal((await s.admin.get('/api/planner?day=2026-12-31')).data.batteries[0].name, 'P40');
      assert.equal((await s.admin.get('/api/planner?day=2026-01-01')).status, 404);
      const then = (await s.admin.get('/api/customers?day=2026-12-31&q=hyper&sort=name')).data.customers;
      assert.deepEqual(then.map((x) => x.mobile), ['9811122233']);
      assert.equal((await s.admin.get('/api/customers/9811122233?day=2026-12-31')).data.customer.mobile, '9811122233');
      assert.equal((await client(s.base).get('/api/planner?day=2026-12-31')).status, 401);
      const { nextIst, istDay } = require('../lib/snapshots');
      assert.equal(new Date(nextIst(23, 59, Date.parse('2027-01-02T10:00:00Z'))).toISOString(), '2027-01-02T18:29:00.000Z');
      assert.equal(istDay(Date.parse('2027-01-02T18:40:00Z')), '2027-01-03');
      await s.admin.post('/api/planner/battery/' + (await s.admin.get('/api/planner')).data.batteries[0].id + '/details', { name: 'P40' });

      await c.tool('save_battery', { name: 'Second' });
      const ids = async () => (await s.admin.get('/api/planner')).data.batteries;
      let [one, two] = await ids();
      await s.admin.post('/api/planner/battery/' + two.id, { swap: one.id });
      assert.deepEqual((await ids()).map((x) => x.name), ['Second', 'P40']);
      await s.admin.post('/api/planner/battery/' + one.id, { active: false });
      const off = (await s.admin.get('/api/planner')).data;
      assert.deepEqual(off.batteries.map((x) => x.active), [true, false]);
      assert.deepEqual(off.trading, [], 'a switched-off battery holds nothing back and offers nothing');
      assert.equal((await c.tool('order_plan', {})).batteries.length, 1);
      assert.equal((await client(s.base).post('/api/planner/battery/' + one.id, { active: true })).status, 401);
      await c.tool('remove_planner_entry', { what: 'battery', battery: 'Second' });

      assert.equal((await c.tool('remove_planner_entry', { what: 'battery', battery: 'P40' })).removed, 'battery');
      assert.deepEqual(await c.tool('get_battery', {}), []);
    } finally { await s.stop(); }
  });
});

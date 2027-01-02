// The MCP server: lets a team member's Claude read and update the CRM. It speaks plain JSON-RPC over HTTP POST (the
// "streamable HTTP" transport, answering with JSON). Every call is made as one signed-in member, so every write is stamped
// with their name. No tool deletes anything about customers; only planner entries can be removed. A customer is identified by their mobile number.
'use strict';
const { ENUMS } = require('./data');

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const today = () => new Date().toISOString().slice(0, 10);
const text = (v) => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const fail = (msg) => ({ isError: true, content: [{ type: 'text', text: msg }] });
const str = (s) => ({ type: 'string', description: s });
const en = (list, s) => ({ type: 'string', enum: list, description: s });

const MOBILE = str('Mobile number, 10 digits (+91 and spaces are fine). It is the unique key: one customer per number.');
const PROFILE_PROPS = {
  name: str('Contact person name'), company: str('Company or shop name'), email: str('Email'), address: str('Full street address'), city: str('City'), state: str('State'), pincode: str('6-digit pincode'), gstin: str('GST number, 15 characters'),
  about: str('What the company does, in a sentence or two'), source: en(ENUMS.SOURCES, 'Where this customer came from'), source_detail: str('More about where from'),
  buyer_type: en(ENUMS.BUYER_TYPES, 'trader = buys to resell; oem = makes its own products with what it buys'), business: en(ENUMS.BUSINESSES, 'What kind of business they are'),
  looking_for: str('What they are looking for'), application: str('What they will use it for'), cell_format: str('Cell type or size: 18650, 21700, LiFePO4...'), monthly_volume: str('How much they need and how often'), urgency: en(ENUMS.URGENCY, 'How soon they need it'),
};

const customerOut = (c) => ({
  mobile: c.mobile, name: c.name, company: c.company, email: c.email, address: c.address, city: c.city, state: c.state, pincode: c.pincode, gstin: c.gstin, about: c.about,
  source: c.source, source_detail: c.source_detail, buyer_type: c.buyer_type, business: c.business, looking_for: c.looking_for, application: c.application, cell_format: c.cell_format, monthly_volume: c.monthly_volume, urgency: c.urgency,
  zoho: c.zoho_status === 'created' ? 'in Zoho Books' : c.zoho_status === 'not_created' ? 'not in Zoho Books' : 'not checked', zoho_refreshed_at: c.zoho_checked_at || null, created_by: c.created_by_name,
});

const num = (s) => ({ type: 'number', description: s });
const obj = (properties, required) => ({ type: 'object', properties, ...(required ? { required } : {}) });
const SKU = str('The Zoho SKU code. Use find_zoho to look it up; never guess it.');
const out = (r) => (r.error ? fail(r.error) : text(r));
const GRADES = { general_sku: str('SKU of the general grade item. Leave out if not known yet (it shows as orphan).'), premium_sku: str('SKU of the premium item (SKUs starting with P), if there is one') };

const PLANNER = [
  { name: 'planner_refresh', description: 'Battery Planner: reads items, stock and purchase bills from Zoho Books now. Run it after things change in Zoho. Nothing is written to Zoho.', inputSchema: obj({}),
    run: async (c) => { const r = await c.zoho.pullPlanner(c.planner); return r.error ? fail(r.error) : text(r); } },
  { name: 'find_zoho', description: 'Battery Planner: searches the Zoho items the CRM has read (by name or SKU), so the right SKU can be linked. Up to 25.', inputSchema: obj({ query: str('Words from the item name, or part of a SKU') }, ['query']),
    run: (c, me, a) => text(c.planner.findItems(a.query)) },
  { name: 'save_battery', description: 'Battery Planner: creates a battery type, or changes it: its Zoho Commerce collection, how many packs you aim to build and the share that should be premium.',
    inputSchema: obj({ name: str('Battery name, e.g. "32700 48V 40Ah"'), new_name: str('Only to rename it'), collection_name: str('Zoho Commerce collection this battery belongs to, exactly as Zoho names it; "orphan" to unlink'), info_html: str('Notes shown behind the info icon on the battery, as HTML. Replaces what is there; get_battery shows it'), collection_id: str('That collection\'s id, if known'), target_packs: num('Packs you aim to build'), premium_percent: num('0 to 100'), active: { type: 'boolean', description: 'false hides it from the active list and leaves it out of the combined order plan and spare stock' } }, ['name']),
    run: (c, me, a) => out(c.planner.saveBattery(a, me.name)) },
  { name: 'save_part', description: 'Battery Planner: adds or replaces one part of a battery: quantity per battery and the items that fill it. When there are material choices (plastic, brass, nickel), send them all in options with share_percent adding to 100. Confirm the SKUs with the user before saving.',
    inputSchema: obj({ battery: str('Battery name'), part: str('Part name, e.g. "PG7 gland"'), qty_per_battery: num('How many one battery needs, in the item\'s unit (kg for nickel strip sold by weight)'), unit: str('Only if it differs from the Zoho unit'), ...GRADES,
      options: { type: 'array', description: 'Material choices; leave out when there is only one', items: obj({ material: str('e.g. Brass'), share_percent: num('Share of customers who take this'), ...GRADES }, ['material', 'share_percent']) } }, ['battery', 'part', 'qty_per_battery']),
    run: (c, me, a) => out(c.planner.savePart(a)) },
  { name: 'link_sku', description: 'Battery Planner: maps or remaps one slot of a part to a Zoho item. Leave sku empty to unlink.',
    inputSchema: obj({ battery: str('Battery name'), part: str('Part name'), material: str('Which material, when the part has several'), grade: en(['general', 'premium'], 'Which slot'), sku: SKU }, ['battery', 'part', 'grade']),
    run: (c, me, a) => out(c.planner.linkSku(a)) },
  { name: 'save_purchaser', description: 'Battery Planner: adds or updates someone you buy from. benchmark marks the one others are compared with (ARB).',
    inputSchema: obj({ name: str('Purchaser name, as the vendor is named in Zoho if they are there'), phone: str('Phone'), zoho_vendor_id: str('Zoho vendor id, if known'), benchmark: { type: 'boolean', description: 'true for ARB' } }, ['name']),
    run: (c, me, a) => out(c.planner.savePurchaser(a)) },
  { name: 'save_quote', description: 'Battery Planner: records what a supplier charges for an item: the price, the unit they sell it in and how many pieces that unit holds, the minimum they sell in pieces (buying MOQ) and delivery days. Suppliers are compared on the price of one piece. Where Zoho has bills, the last bill price is what is shown.',
    inputSchema: obj({ purchaser: str('Purchaser name'), phone: str('Their phone'), sku: SKU, price: num('Rupees for one of the supplier\'s units'), unit: str('Supplier\'s unit, e.g. box, kg, pcs'), pieces_per_unit: num('Pieces in that unit; leave out if priced per piece'), buy_moq: num('Smallest quantity they will sell'), delivery_days: num('Days to deliver') }, ['purchaser', 'sku', 'price']),
    run: (c, me, a) => out(c.planner.saveQuote(a, me.name)) },
  { name: 'save_item_details', description: 'Battery Planner: keeps your own notes on an item (size, thickness, brand...; not shown on the CRM page, which shows Zoho data only) and its sale MOQ, the smallest quantity a customer must buy. A sale MOQ set in Zoho wins over this one. An empty value removes a detail.',
    inputSchema: obj({ sku: SKU, sale_moq: num('Smallest quantity you sell'), details: { type: 'array', items: obj({ name: str('e.g. Thickness'), value: str('e.g. 0.15 mm') }, ['name', 'value']) } }, ['sku']),
    run: (c, me, a) => out(c.planner.saveItemDetails(a)) },
  { name: 'get_battery', description: 'Battery Planner: each battery with its parts, linked items, stock, buildable packs (standard and premium) and orphans. Leave the name empty for all.', inputSchema: obj({ name: str('Battery name') }),
    run: (c, me, a) => { const o = c.planner.overview(), want = String(a.name || '').trim().toLowerCase(), list = o.batteries.filter((b) => !want || b.name.toLowerCase() === want);
      if (want && !list.length) return fail('No battery called "' + a.name + '"');
      const item = (id) => { const i = o.items[id]; return i ? { sku: i.sku, name: i.name, stock: i.stock, sale_moq: i.sale_moq, cost_price: i.cost, selling_price: i.rate } : 'ORPHAN'; };
      return text(list.map((b) => ({ battery: b.name, active: b.active, collection: b.collection || 'ORPHAN', info_html: b.info || undefined, target_packs: b.target, premium_percent: b.premium_percent, packs_standard: b.standard, packs_premium_first: b.premium, limited_by: b.standard_limit,
        not_available: b.premium_missing.length ? b.premium_missing : undefined,
        parts: b.parts.map((p) => ({ part: p.name, tracked: p.tracked, qty_per_battery: p.qty, unit: p.unit, options: p.options.map((x) => ({ material: x.material || undefined, share_percent: x.share, category: (o.items[x.general] || o.items[x.premium] || {}).category?.name, general: item(x.general), premium: x.premium ? item(x.premium) : undefined })) })) }))); } },
  { name: 'item_history', description: 'Battery Planner: one item by SKU: stock, your notes, and every purchaser with price, comparison with ARB, buying MOQ and bill history.', inputSchema: obj({ sku: SKU }, ['sku']),
    run: (c, me, a) => out(c.planner.itemHistory(a.sku)) },
  { name: 'order_plan', description: 'Battery Planner: what to order, from the cheapest and second cheapest purchaser, to build a number of packs. Leave battery empty for all batteries at their targets.', inputSchema: obj({ battery: str('Battery name'), packs: num('Packs to build (default: its target)'), premium_percent: num('0 to 100') }),
    run: (c, me, a) => out(c.planner.orderPlan(a)) },
  { name: 'trading_stock', description: 'Battery Planner: stock beyond what the batteries need, at least one sale MOQ, which can be sold on its own.', inputSchema: obj({}),
    run: (c) => text(c.planner.overview().trading) },
  { name: 'remove_planner_entry', description: 'Battery Planner: removes a battery, one of its parts, or a purchaser quote. Ask the user to confirm first; it cannot be undone. Customers, and anything in Zoho, are never touched.',
    inputSchema: obj({ what: en(['battery', 'part', 'quote'], 'What to remove'), battery: str('Battery name'), part: str('Part name'), purchaser: str('For a quote'), sku: str('For a quote') }, ['what']),
    run: (c, me, a) => out(c.planner.remove(a)) },
];

const TOOLS = [
  { name: 'who_am_i', description: 'Shows which team member you are signed in as. Everything you save is recorded under this name.', inputSchema: { type: 'object', properties: {} },
    run: (c, me) => text({ name: me.name, username: me.username, today: today() }) },
  { name: 'search_customers', description: 'Finds customers by name, company, mobile number, city, or any words from their log. Leave the query empty for the most recently active. Returns up to 25.',
    inputSchema: { type: 'object', properties: { query: str('Words or a mobile number'), state: str('Only customers in this state'), buyer_type: en(ENUMS.BUYER_TYPES, 'Only traders or only OEMs') } },
    run: (c, me, a) => text(c.repo.customers({ q: a.query, buyer: a.buyer_type, state: a.state }).slice(0, 25).map((x) => ({ ...customerOut(x), last_log: x.last_at, next_follow_up: x.next_follow_up }))) },
  { name: 'get_customer', description: 'Shows one customer by mobile number: address and details, the other people there, the invoices, quotes and sales orders last read from Zoho Books, and the log (newest first). Call refresh_from_zoho first when up-to-date figures matter.',
    inputSchema: { type: 'object', properties: { mobile: MOBILE }, required: ['mobile'] },
    run: (c, me, a) => { const x = c.repo.customer(a.mobile); if (!x) return fail('No customer with that mobile number');
      return text({ ...customerOut(x), still_unknown: x.missing, contacts: x.contacts.map((k) => ({ name: k.name, role: k.role, mobile: k.mobile, email: k.email })), ...c.repo.zohoDocs(x.mobile), log: x.interactions.slice(0, 50).map((i) => ({ type: i.type, summary: i.summary, amount: i.amount, next_date: i.next_date, by: i.by_name, at: i.at })) }); } },
  { name: 'refresh_from_zoho', description: 'Reads this customer directly from Zoho Books now (matched by mobile number) and updates the CRM: address, company, email, GST number, invoices, quotes and sales orders. Details Zoho has replace what the CRM had. Nothing is written to Zoho.',
    inputSchema: { type: 'object', properties: { mobile: MOBILE }, required: ['mobile'] },
    run: async (c, me, a) => { const r = await c.zoho.refresh(a.mobile, me.id); if (r.error) return fail(r.error);
      if (!r.found) return text({ found: false, note: 'No contact in Zoho Books has this mobile number. Tell the user to add the customer, or their mobile, in Zoho Books.' });
      return text({ ...r, customer: customerOut(c.repo.customer(a.mobile)), ...c.repo.zohoDocs(a.mobile) }); } },
  { name: 'add_customer', description: 'Adds a new customer. The mobile number is required and must not already belong to a customer (search first; if it exists, use update_customer). Afterwards call refresh_from_zoho to bring in their address, invoices and quotes.',
    inputSchema: { type: 'object', properties: { mobile: MOBILE, ...PROFILE_PROPS }, required: ['mobile', 'name'] },
    run: (c, me, a) => { const r = c.repo.addCustomer(a, me.id); return r.error ? fail(r.error) : text({ saved: true, ...customerOut(r.customer), still_unknown: r.missing }); } },
  { name: 'update_customer', description: 'Adds or corrects details on an existing customer, found by mobile number. Only the details you send are changed, and a blank never erases anything. Note that refresh_from_zoho replaces address, company, email and GST number with what Zoho Books has.',
    inputSchema: { type: 'object', properties: { mobile: MOBILE, ...PROFILE_PROPS }, required: ['mobile'] },
    run: (c, me, a) => { const r = c.repo.updateCustomer(a.mobile, a, me.id); return r.error ? fail(r.error) : text({ saved: true, changed: r.changed, still_unknown: r.missing }); } },
  { name: 'save_customer_contact', description: 'Adds, or updates, another person at the customer\'s company, each with their own mobile number. Blanks never erase anything.',
    inputSchema: { type: 'object', properties: { mobile: MOBILE, contact_mobile: str('This person\'s own 10-digit mobile number'), name: str('Their name'), role: str('Their role: buyer, engineer, accounts...'), email: str('Their email'), notes: str('Anything useful') }, required: ['mobile', 'contact_mobile', 'name'] },
    run: (c, me, a) => { const r = c.repo.saveContact(a.mobile, { mobile: a.contact_mobile, name: a.name, role: a.role, email: a.email, notes: a.notes }, me.id); return r.error ? fail(r.error) : text({ saved: true, created: r.created, contact: r.contact }); } },
  { name: 'add_log', description: 'Writes an entry in the customer\'s log: a note, call, WhatsApp chat, visit, quote, order, payment, dispatch or follow-up. Add next_date (YYYY-MM-DD) when a follow-up is due, and amount for money.',
    inputSchema: { type: 'object', properties: { mobile: MOBILE, type: en(ENUMS.TYPES, 'What kind of entry; use "note" for anything else'), summary: str('What happened, in your own words'), amount: { type: 'number', description: 'Money involved in rupees' }, next_date: str('Follow-up date, YYYY-MM-DD') }, required: ['mobile', 'summary'] },
    run: (c, me, a) => { const r = c.repo.addInteraction({ mobile: a.mobile, type: a.type || 'note', summary: a.summary, amount: a.amount, nextDate: a.next_date }, me.id);
      return r.error ? fail(r.error) : text({ saved: true, type: r.interaction.type, next_date: r.interaction.next_date }); } },
  { name: 'follow_ups', description: 'Lists the customers whose latest log entry has a follow-up date of today or earlier (oldest first).', inputSchema: { type: 'object', properties: {} },
    run: (c) => text(c.repo.followUps(today()).map((f) => ({ mobile: f.mobile, name: f.name, due: f.next_date, last_summary: f.summary, by: f.by_name }))) },
  ...PLANNER,
];

const INSTRUCTIONS = (me) => 'This is the Arambhika CRM: customers, and a Battery Planner. You are connected as ' + me.name + '; everything you save is recorded under this name. ' +
  'A customer is identified by mobile number, which must be unique: search first, and if one exists use update_customer instead of add_customer. ' +
  'Address, invoices, quotes and sales orders come from Zoho Books: the CRM reads them itself when you call refresh_from_zoho, so do not type them in. ' +
  'Record calls, chats, visits and anything worth remembering with add_log. Never invent a detail you were not given. ' +
  'Battery Planner: items, stock and bills come from Zoho Books (planner_refresh). Find SKUs with find_zoho and show them to the user before linking; never guess a SKU, price or quantity.';

// one JSON-RPC message in, one reply out (null when no reply is wanted)
async function handle(ctx, me, msg) {
  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  const error = (code, message) => ({ jsonrpc: '2.0', id: msg.id == null ? null : msg.id, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return error(-32600, 'Invalid request');
  if (msg.id === undefined) return null; // a notification, such as "initialized"
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params && msg.params.protocolVersion;
      return reply({ protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'arambhika-crm', version: '3.1.0' }, instructions: INSTRUCTIONS(me) });
    }
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === (msg.params && msg.params.name));
      if (!tool) return error(-32602, 'Unknown tool');
      const args = (msg.params && msg.params.arguments) || {};
      if (typeof args !== 'object' || Array.isArray(args)) return reply(fail('The arguments must be an object'));
      try { return reply(await tool.run(ctx, me, args)); } catch (e) { return reply(fail('Something went wrong. Nothing was changed.')); }
    }
    default: return error(-32601, 'Method not found');
  }
}

// a short fingerprint of every tool definition, shown on /health, so it is easy to tell which version a server is serving
const schemaHash = () => require('crypto').createHash('sha256').update(JSON.stringify(TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })))).digest('hex').slice(0, 8);

module.exports = { handle, TOOLS, schemaHash };

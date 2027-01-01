// CSV downloads. Cells that a spreadsheet would run as a formula are given a leading apostrophe.
'use strict';

const cell = (v) => {
  let s = String(v == null ? '' : v);
  if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const toCsv = (rows) => '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'; // the mark at the start makes Excel read ₹ and Hindi correctly

// one row per customer, with what is owed and the latest log entry
function customerRows(repo) {
  const cols = ['mobile', 'name', 'company', 'email', 'address', 'city', 'state', 'pincode', 'gstin', 'buyer_type', 'business', 'about', 'source', 'looking_for', 'application', 'cell_format', 'monthly_volume', 'urgency'];
  const rows = [[...cols, 'last_invoice', 'amount_due', 'last_quote', 'last_log_date', 'last_log', 'next_follow_up', 'other_contacts']];
  for (const x of repo.customers({ limit: 100000 })) {
    const c = repo.customer(x.mobile), log = c.interactions[0];
    rows.push([...cols.map((k) => c[k]), x.last_invoice || '', x.due || 0, x.last_quote || '', log ? log.at.slice(0, 10) : '', log ? log.summary : '', x.next_follow_up || '',
      c.contacts.map((k) => [k.name, k.role, k.mobile].filter(Boolean).join(' ')).join('; ')]);
  }
  return rows;
}

module.exports = { toCsv, customerRows };

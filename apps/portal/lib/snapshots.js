// Daily snapshots: what the CRM showed at 11:59 PM India time, kept per day so a past day can be looked at. Read only.
'use strict';
const zlib = require('zlib');

const IST = 5.5 * 3600 * 1000;
const istDay = (ms = Date.now()) => new Date(ms + IST).toISOString().slice(0, 10);
// the next moment it is hh:mm in India
function nextIst(hh, mm, from = Date.now()) {
  const d = new Date(from + IST);
  let at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hh, mm) - IST;
  if (at <= from) at += 86400000;
  return at;
}

function createSnapshots(repo, planner) {
  const db = repo.db;
  db.exec('CREATE TABLE IF NOT EXISTS snapshots (day TEXT PRIMARY KEY, at TEXT NOT NULL, data BLOB NOT NULL)');
  let last = null; // the day being looked at, kept unpacked

  function take(day = istDay()) {
    const customers = repo.customers({});
    const detail = {};
    for (const c of customers) detail[c.mobile] = { customer: repo.customer(c.mobile), docs: repo.zohoDocs(c.mobile) };
    const data = { planner: planner.overview(), customers, detail, options: { buyer_types: repo.BUYER_TYPES, states: repo.states() } };
    db.prepare('INSERT OR REPLACE INTO snapshots (day, at, data) VALUES (?, ?, ?)').run(day, new Date().toISOString(), zlib.gzipSync(JSON.stringify(data)));
    last = null;
    return day;
  }
  const days = () => db.prepare('SELECT day, at FROM snapshots ORDER BY day DESC').all().map((r) => ({ day: r.day, at: r.at }));
  function load(day) {
    if (last && last.day === day) return last;
    const row = db.prepare('SELECT at, data FROM snapshots WHERE day = ?').get(String(day));
    if (!row) return null;
    last = { day, at: row.at, ...JSON.parse(zlib.gunzipSync(Buffer.from(row.data)).toString('utf8')) };
    return last;
  }

  // the customer list of a past day, searched and sorted like the live one
  function customers(snap, { q, buyer, state, sort } = {}) {
    const term = String(q || '').trim().toLowerCase(), newest = (key) => (a, b) => String(b[key] || '').localeCompare(String(a[key] || ''));
    const list = snap.customers.filter((c) => (!term || [c.name, c.company, c.mobile, c.city].join(' ').toLowerCase().includes(term))
      && (!buyer || c.buyer_type === buyer) && (!state || String(c.state).toLowerCase() === String(state).toLowerCase()));
    const order = { invoice: newest('last_invoice'), quote: newest('last_quote'), log: newest('last_at'), due: (a, b) => (b.due || 0) - (a.due || 0), name: (a, b) => a.name.localeCompare(b.name) };
    return order[sort] ? [...list].sort(order[sort]) : list;
  }

  // At 11:55 PM India time the planner is read from Zoho, and at 11:59 PM the day is kept.
  function schedule(zoho) {
    const later = (at, fn) => setTimeout(fn, Math.max(0, at - Date.now())).unref();
    const round = () => later(nextIst(23, 55), async () => {
      const day = istDay(), takeAt = nextIst(23, 59);
      try { if (zoho.status().connected) await zoho.pullPlanner(planner); } catch (e) { console.error('[snapshot] Zoho not read:', e.message); }
      later(takeAt, () => { try { take(day); } catch (e) { console.error('[snapshot] not kept:', e.message); } round(); });
    });
    round();
  }

  return { take, days, load, customers, schedule };
}

module.exports = { createSnapshots, nextIst, istDay };

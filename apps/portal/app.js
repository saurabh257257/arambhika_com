// The CRM: sign in, then view customers, what Zoho Books says about them, and their log. Only the admin can connect Zoho.
'use strict';
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const compression = require('compression');
const { open, TYPES } = require('./lib/db');
const mcp = require('./lib/mcp');
const oauth = require('./lib/oauth');
const { createZoho } = require('./lib/zoho');
const { createPlanner } = require('./lib/planner');
const { toCsv, customerRows } = require('./lib/csv');
const { createSnapshots } = require('./lib/snapshots');

const safeEqual = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function createApp({ dataDir, adminPassword, sessionSecret, fetchFn, zohoDc = 'in', zohoGap }) {
  if (!adminPassword) throw new Error('ADMIN_PASSWORD is not set. Refusing to start without a login password.');
  const secret = sessionSecret || crypto.randomBytes(32).toString('hex');
  const repo = open(dataDir);
  const zoho = createZoho(repo, { fetchFn: fetchFn || fetch, dc: zohoDc, gap: zohoGap });
  const planner = createPlanner(repo);
  const ctx = { repo, zoho, planner };
  const snapshots = createSnapshots(repo, planner);

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(compression());
  app.use(express.json({ limit: '100kb' }));
  app.use((req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow'); res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN'); res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  // ---- sessions: a signed cookie that holds who you are and when it ends ----
  const COOKIE = 'pt_session', HOURS = 12;
  const sign = (p) => crypto.createHmac('sha256', secret).update(p).digest('base64url');
  const issue = (uid) => { const p = Buffer.from(JSON.stringify({ id: uid, exp: Date.now() + HOURS * 3600 * 1000 })).toString('base64url'); return p + '.' + sign(p); };
  function sessionUser(req) {
    const raw = (req.headers.cookie || '').split(';').map((x) => x.trim()).find((x) => x.startsWith(COOKIE + '='));
    if (!raw) return null;
    const [p, mac] = decodeURIComponent(raw.slice(COOKIE.length + 1)).split('.');
    if (!p || !mac || !safeEqual(mac, sign(p))) return null;
    let d; try { d = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')); } catch (e) { return null; }
    if (!d || !(d.exp > Date.now())) return null;
    if (d.id === 'admin') return { id: 'admin', name: 'Admin', role: 'admin' };
    const m = repo.member(d.id);
    return m && m.active ? { id: m.id, name: m.name, role: m.role } : null; // a switched-off member is out at once
  }
  const requireUser = (req, res, next) => {
    const u = sessionUser(req);
    if (u) { req.user = u; return next(); }
    return req.originalUrl.startsWith('/api/') ? res.status(401).json({ error: 'Please sign in' }) : res.redirect('/login.html');
  };
  const requireAdmin = (req, res, next) => (req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Admin only' }));
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !/^application\/json/i.test(req.headers['content-type'] || '')) return res.status(415).json({ error: 'JSON only' });
    next();
  });

  const tries = new Map();
  app.post('/api/auth/login', (req, res) => {
    const t = Date.now(), recent = (tries.get(req.ip) || []).filter((x) => x > t - 10 * 60 * 1000);
    if (recent.length >= 10) return res.status(429).json({ error: 'Too many attempts. Please wait a few minutes.' });
    const username = String((req.body && req.body.username) || '').trim().toLowerCase(), password = String((req.body && req.body.password) || '');
    let uid = null;
    if (username === 'admin') { if (safeEqual(password, adminPassword)) uid = 'admin'; }
    else { const m = repo.login(username, password); if (m) uid = m.id; }
    if (!uid) { recent.push(t); tries.set(req.ip, recent); return res.status(401).json({ error: 'Wrong username or password' }); }
    tries.delete(req.ip);
    res.cookie(COOKIE, issue(uid), { httpOnly: true, sameSite: 'lax', secure: req.secure || req.headers['x-forwarded-proto'] === 'https', maxAge: HOURS * 3600 * 1000, path: '/' });
    res.json({ ok: true });
  });
  app.post('/api/auth/logout', (req, res) => { res.clearCookie(COOKIE, { path: '/' }); res.json({ ok: true }); });
  app.get('/health', (req, res) => res.json({ status: 'ok', tools: mcp.TOOLS.length, schema: mcp.schemaHash() }));

  // ---- pages: only the sign-in page is open ----
  const pub = path.join(__dirname, 'public');
  const send = (f) => (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(pub, f)); };
  app.get('/login.html', (req, res, next) => (sessionUser(req) ? res.redirect('/') : send('login.html')(req, res, next)));
  app.get('/login.js', send('login.js'));
  app.get('/style.css', send('style.css'));
  app.get('/planner.css', send('planner.css'));
  app.get('/planner.js', requireUser, send('planner.js'));
  app.get('/', requireUser, send('index.html'));
  app.get('/index.html', requireUser, (req, res) => res.redirect('/'));
  app.get('/portal.js', requireUser, send('portal.js'));

  oauth.install(app, repo, tries, (username, password) => (String(username || '').trim().toLowerCase() === 'admin'
    ? (safeEqual(password || '', adminPassword) ? repo.member('admin') : null) : repo.login(username, password)));

  // ---- MCP: one address for everyone, who signs in with a CRM username and password (not the browser cookie) ----
  app.all('/mcp', async (req, res) => {
    if (req.method !== 'POST') return res.status(405).set('Allow', 'POST').json({ error: 'Use POST' });
    const t = Date.now(), recent = (tries.get('mcp' + req.ip) || []).filter((x) => x > t - 10 * 60 * 1000);
    if (recent.length >= 30) return res.status(429).json({ error: 'Too many wrong sign-ins. Please wait a few minutes.' });
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const m = repo.memberByAccessToken(bearer);
    if (!m) { recent.push(t); tries.set('mcp' + req.ip, recent); return res.status(401).set('WWW-Authenticate', 'Bearer resource_metadata="' + req.protocol + '://' + req.get('host') + '/.well-known/oauth-protected-resource' + req.path + '"').json({ error: 'Sign in again: connect this address in Claude with your CRM username and password.' }); }
    tries.delete('mcp' + req.ip);
    const body = req.body;
    if (Array.isArray(body)) { const out = (await Promise.all(body.map((x) => mcp.handle(ctx, m, x)))).filter(Boolean); return out.length ? res.json(out) : res.status(202).end(); }
    const out = await mcp.handle(ctx, m, body);
    return out ? res.json(out) : res.status(202).end();
  });

  app.use('/api', requireUser);

  app.get('/api/me', (req, res) => res.json({ user: req.user, types: TYPES }));

  const answer = (res, r, body) => (r.error ? res.status(r.status || 400).json({ error: r.error }) : res.json(body || { ok: true }));
  // ---- a past day: ?day=YYYY-MM-DD answers from that day's snapshot ----
  app.get('/api/snapshots', (req, res) => res.json({ days: snapshots.days() }));
  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET' || !req.query.day) return next();
    const snap = snapshots.load(String(req.query.day));
    if (!snap) return res.status(404).json({ error: 'Nothing was kept for that day' });
    const parts = req.path.split('/').filter(Boolean);
    if (req.path === '/planner') return res.json({ ...snap.planner, refresh: { running: false, last: { at: snap.at } } });
    if (req.path === '/customers') return res.json({ customers: snapshots.customers(snap, req.query), options: snap.options });
    if (parts[0] === 'customers' && parts.length === 2) { const one = snap.detail[parts[1]]; return one ? res.json({ ...one, zoho: false }) : res.status(404).json({ error: 'That customer was not there on this day' }); }
    res.status(400).json({ error: 'Not kept in the daily snapshot' });
  });
  // ---- customers (view only, apart from refreshing from Zoho) ----
  // Refresh from Zoho for all customers: starts in the background, and the page asks how far it has got
  app.get('/api/sync', (req, res) => res.json(zoho.syncState()));
  app.post('/api/sync', (req, res) => {
    if (!zoho.status().connected) return res.status(400).json({ error: 'Zoho Books is not connected yet' });
    zoho.sync().catch(() => {});
    res.json(zoho.syncState());
  });
  app.get('/api/customers', (req, res) => res.json({
    customers: repo.customers({ q: req.query.q, buyer: String(req.query.buyer || ''), state: String(req.query.state || ''), sort: String(req.query.sort || '') }),
    options: { buyer_types: repo.BUYER_TYPES, states: repo.states() },
  }));
  app.get('/api/customers/:mobile', (req, res) => {
    const c = repo.customer(req.params.mobile);
    return c ? res.json({ customer: c, docs: repo.zohoDocs(c.mobile), zoho: zoho.status().connected }) : res.status(404).json({ error: 'Customer not found' });
  });
  app.get('/api/customers/:mobile/docs/:kind', async (req, res) => { const r = await zoho.detail(req.params.mobile, req.params.kind, String(req.query.number || '')); answer(res, r, r); });
  app.delete('/api/customers/:mobile/contacts/:contact', requireAdmin, (req, res) => { const r = repo.removeContact(req.params.mobile, req.params.contact, req.user.id); answer(res, r, r); });
  app.post('/api/customers/:mobile/refresh', async (req, res) => { const r = await zoho.refresh(req.params.mobile, req.user.id); answer(res, r, r); });
  // admin only, and the admin has to send the customer's mobile number back as a confirmation
  app.delete('/api/customers/:mobile', requireAdmin, (req, res) => {
    const c = repo.customer(req.params.mobile);
    if (!c) return res.status(404).json({ error: 'Customer not found' });
    if (String((req.body || {}).confirm || '') !== c.mobile) return res.status(400).json({ error: 'Type the customer\'s mobile number to confirm' });
    const r = repo.deleteCustomer(c.mobile, req.user.id); answer(res, r, r);
  });
  // ---- Battery Planner (view only; things are added through Claude) ----
  app.get('/api/planner', (req, res) => res.json({ ...planner.overview(), refresh: zoho.plannerState() }));
  // the only changes made on the page itself: active or inactive, and the order of the list
  app.post('/api/planner/part/:id', (req, res) => { const r = planner.track(req.params.id, (req.body || {}).tracked); answer(res, r, r); });
  app.post('/api/planner/battery/:id', (req, res) => { const r = planner.arrange(req.params.id, req.body || {}); answer(res, r, r); });
  app.post('/api/planner/battery/:id/details', (req, res) => { const r = planner.edit(req.params.id, req.body || {}); answer(res, r, r); });
  app.get('/api/planner/order', (req, res) => { const r = planner.orderPlan({ battery: String(req.query.battery || ''), packs: req.query.packs, premium_percent: req.query.premium }); answer(res, r, r); });
  app.get('/api/planner/refresh', (req, res) => res.json(zoho.plannerState()));
  app.post('/api/planner/refresh', (req, res) => {
    if (!zoho.status().connected) return res.status(400).json({ error: 'Zoho Books is not connected yet' });
    zoho.pullPlanner(planner).catch(() => {});
    res.json(zoho.plannerState());
  });

  // ---- CSV downloads ----
  const csv = (res, name, rows) => res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'private, no-store',
    'Content-Disposition': 'attachment; filename="arambhika-' + name + '-' + new Date().toISOString().slice(0, 10) + '.csv"' }).send(toCsv(rows));
  app.get('/api/export/customers.csv', (req, res) => csv(res, 'customers', customerRows(repo)));
  app.get('/api/export/planner.csv', (req, res) => csv(res, 'battery-planner', planner.exportRows()));

  // ---- connecting Zoho Books (admin only). The keys are typed on the CRM page and kept in its database. ----
  const callback = (req) => req.protocol + '://' + req.get('host') + '/zoho/callback';
  app.get('/api/zoho', requireAdmin, (req, res) => res.json({ ...zoho.status(), sync: zoho.lastSync(), redirectUri: callback(req) }));
  app.post('/api/zoho/connect', requireAdmin, (req, res) => {
    const clientId = String((req.body || {}).clientId || '').trim(), clientSecret = String((req.body || {}).clientSecret || '').trim();
    if (!/^[\w.]{10,100}$/.test(clientId) || !/^\w{10,100}$/.test(clientSecret)) return res.status(400).json({ error: 'Paste the Client ID and Client Secret from api-console.zoho.in' });
    const exp = String(Date.now() + 10 * 60 * 1000);
    res.json({ url: zoho.begin({ clientId, clientSecret, redirectUri: callback(req), state: exp + '.' + sign('zoho' + exp) }) });
  });
  app.post('/api/zoho/reapprove', requireAdmin, (req, res) => {
    const exp = String(Date.now() + 10 * 60 * 1000), url = zoho.reapprove({ redirectUri: callback(req), state: exp + '.' + sign('zoho' + exp) });
    return url ? res.json({ url }) : res.status(400).json({ error: 'Connect Zoho first' });
  });
  app.post('/api/zoho/disconnect', requireAdmin, (req, res) => { zoho.disconnect(); res.json({ ok: true }); });
  // Zoho sends the admin back here. The signed state proves the request started on this server a few minutes ago.
  app.get('/zoho/callback', requireUser, requireAdmin, async (req, res) => {
    const [exp, mac] = String(req.query.state || '').split('.');
    const done = (msg) => res.redirect('/#zoho/' + encodeURIComponent(msg));
    if (!mac || !safeEqual(mac, sign('zoho' + exp)) || !(Number(exp) > Date.now())) return done('That approval expired. Please connect again.');
    if (!req.query.code) return done('Zoho was not approved.');
    try { done('Connected to ' + (await zoho.finish({ code: String(req.query.code), redirectUri: callback(req) }))); }
    catch (e) { done(String(e.message).slice(0, 200)); }
  });

  app.use((req, res) => (req.originalUrl.startsWith('/api/') ? res.status(404).json({ error: 'Not found' }) : res.status(404).type('text').send('Not found')));
  app.repo = repo; app.zoho = zoho; app.snapshots = snapshots;
  return app;
}

module.exports = { createApp };

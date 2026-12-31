(function () {
  'use strict';
  var seq = 0; // each screen change gets a number, so a slow earlier screen cannot overwrite a newer one
  var $ = function (id) { return document.getElementById(id); }, view = $('view'), me, toastTimer;
  var ICON = { note: '📝', call: '📞', whatsapp: '💬', visit: '🚗', quote: '📄', order: '📦', payment: '💰', dispatch: '🚚', followup: '⏰' };
  var LABEL = { note: 'Note', call: 'Call', whatsapp: 'WhatsApp', visit: 'Visit', quote: 'Quote sent', order: 'Order', payment: 'Payment', dispatch: 'Dispatch', followup: 'Follow-up' };
  var NICE = { email: 'Email', whatsapp: 'WhatsApp', call: 'Call', indiamart: 'IndiaMART', website: 'Website', instagram: 'Instagram', linkedin: 'LinkedIn', referral: 'Referral', exhibition: 'Exhibition', walk_in: 'Walk-in', other: 'Other',
    trader: 'Trader', oem: 'OEM', non_trader: 'OEM', unknown: 'Not known', battery_pack_maker: 'Battery pack maker', ev_maker: 'EV / e-bike maker', solar_storage: 'Solar / energy storage', ups_inverter: 'UPS / inverter', repair_service: 'Repair / service', diy_hobby: 'DIY / hobby', institution_rnd: 'Institution / R&D', reseller_dealer: 'Reseller / dealer',
    immediate: 'Immediately', within_a_month: 'Within a month', later: 'Later', exploring: 'Just exploring' };
  var nice = function (v) { return NICE[v] || v || ''; };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function api(method, url, body) {
    var o = { method: method, headers: {} };
    if (body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
    return fetch(url, o).then(function (r) {
      if (r.status === 401) { location.replace('/login.html'); throw new Error('Please sign in'); }
      return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'Something went wrong'); return j; });
    });
  }
  function toast(t) { var el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600); }
  function fail(e) { toast(e.message || String(e)); }
  function date(d) { if (!d) return ''; var p = String(d).slice(0, 10).split('-'); return p[2] + '-' + p[1] + '-' + p[0]; }
  function when(iso) { return iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; }
  function ago(iso) { if (!iso) return 'Never'; var d = Math.floor((Date.now() - Date.parse(iso)) / 86400000); return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : d + ' days ago'; }
  function money(n) { return n == null || n === '' ? '' : '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 }); }
  function size(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function randomPassword() { var a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789', out = '', b = new Uint32Array(14); crypto.getRandomValues(b); for (var i = 0; i < b.length; i++) out += a[b[i] % a.length]; return out; }
  function pill(t, tone) { return '<span class="pill ' + (tone || '') + '">' + esc(t) + '</span>'; }
  function facts(list) { return '<div class="facts">' + list.filter(function (f) { return f[1]; }).map(function (f) { return '<div class="fact"><small>' + esc(f[0]) + '</small><b>' + esc(f[1]) + '</b></div>'; }).join('') + '</div>'; }
  function debounce(input, fn) { var t; input.addEventListener('input', function () { clearTimeout(t); t = setTimeout(fn, 250); }); }

  // ---------- customers ----------
  var COLORS = ['#0f766e', '#2563eb', '#c2410c', '#7c3aed', '#be185d', '#15803d', '#b45309', '#0e7490'];
  function colorOf(s) { var h = 0; String(s || '?').split('').forEach(function (c) { h = (h * 31 + c.charCodeAt(0)) >>> 0; }); return COLORS[h % COLORS.length]; }
  function avatar(name, big) { var n = String(name || '?').trim(); return '<span class="avatar' + (big ? ' big' : '') + '" style="background:' + colorOf(n) + '">' + esc(n.split(/\s+/).slice(0, 2).map(function (w) { return w[0]; }).join('').toUpperCase()) + '</span>'; }
  function typePill(t) { return t === 'trader' ? '<span class="pill trader">Trader</span>' : t === 'oem' ? '<span class="pill oem">OEM</span>' : ''; }
  function zohoChip(c) { return c.zoho_status === 'created' ? '<span class="pill ok">In Zoho</span>' : c.zoho_status === 'not_created' ? '<span class="pill off">Not in Zoho</span>' : '<span class="pill grey">Zoho ?</span>'; }

  var listState = { q: '', buyer: '', state: '' };
  function customersScreen() {
    var my = seq;
    var qs = ['q', 'buyer', 'state'].map(function (k) { return k + '=' + encodeURIComponent(listState[k]); }).join('&');
    return api('GET', '/api/customers?' + qs).then(function (r) {
      if (my !== seq) return;
      var rows = r.customers, opt = r.options;
      view.innerHTML = '<div class="card"><div class="between"><h2>Customers</h2><span class="muted">' + rows.length + ' shown</span></div>' +
        '<div class="row"><label>Search<input id="q" value="' + esc(listState.q) + '" placeholder="Name, mobile, company, city, anything in their log"></label>' +
        '<label>State<select id="st"><option value="">All states</option>' + opt.states.map(function (s) { return '<option value="' + esc(s.state) + '"' + (listState.state.toLowerCase() === s.state.toLowerCase() ? ' selected' : '') + '>' + esc(s.state) + ' (' + s.n + ')</option>'; }).join('') + '</select></label>' +
        '<label>Type<select id="buyer"><option value="">Trader or OEM</option>' + opt.buyer_types.filter(function (b) { return b !== 'unknown'; }).map(function (b) { return '<option value="' + b + '"' + (listState.buyer === b ? ' selected' : '') + '>' + nice(b) + '</option>'; }).join('') + '</select></label></div>' +
        (rows.length ? '<div class="clist">' + rows.map(function (c) {
          return '<div class="srow" data-go="customer/' + c.mobile + '"><div class="smain">' + avatar(c.name) + '<div><b>' + esc(c.name) + '</b><div class="muted small">' + esc(c.company || '') + '</div><div class="cmeta">' + typePill(c.buyer_type) + ' ' + zohoChip(c) + '</div></div></div>' +
            '<div>' + esc([c.city, c.state].filter(Boolean).join(', ')) + '</div><div>' + esc(c.mobile) + '</div>' +
            '<div class="muted small">' + (c.last_at ? 'Last log ' + ago(c.last_at).toLowerCase() : 'No log yet') + (c.next_follow_up ? '<div>Follow up ' + date(c.next_follow_up) + '</div>' : '') + '</div></div>';
        }).join('') + '</div>' : '<div class="empty">No customers match.</div>') + '</div>';
      var q = $('q');
      debounce(q, function () { listState.q = q.value; customersScreen().then(function () { var n = $('q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); });
      [['st', 'state'], ['buyer', 'buyer']].forEach(function (p) { $(p[0]).addEventListener('change', function (e) { listState[p[1]] = e.target.value; customersScreen(); }); });
    });
  }

  // ---------- one customer: details, then three tabs ----------
  var tab = 'invoices';
  function docTable(list, heads, row, empty) {
    return list.length ? '<div style="overflow-x:auto"><table><thead><tr>' + heads.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + list.map(function (d) { return '<tr>' + row(d).map(function (x) { return '<td>' + x + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' : '<div class="empty">' + empty + '</div>';
  }
  var statusPill = function (s) { var tone = /paid|accepted|invoiced|closed|fulfilled/.test(s) && !/unpaid|partially/.test(s) ? 'ok' : /overdue|void|declined/.test(s) ? 'off' : 'info'; return s ? pill(s.replace(/_/g, ' '), tone) : ''; };

  function tabHtml(c, docs) {
    var none = c.zoho_status === 'not_created' ? 'This mobile number was not found in Zoho Books.' : c.zoho_checked_at ? 'Nothing in Zoho Books.' : 'Not read from Zoho yet. Press Refresh from Zoho.';
    if (tab === 'invoices') {
      var due = docs.invoices.reduce(function (s, d) { return s + (d.status === 'void' || d.status === 'draft' ? 0 : d.balance); }, 0);
      return (docs.invoices.length ? '<div><b>Still to collect: ' + money(due) + '</b></div>' : '') + docTable(docs.invoices, ['Invoice', 'Date', 'Due', 'Total', 'Balance', 'Status'], function (d) { return [esc(d.number), date(d.date), date(d.dueDate), money(d.total), money(d.balance), statusPill(d.status)]; }, none);
    }
    if (tab === 'quotes') {
      return docTable(docs.quotes, ['Quote', 'Date', 'Valid till', 'Total', 'Status'], function (d) { return [esc(d.number), date(d.date), date(d.expiry), money(d.total), statusPill(d.status)]; }, none) +
        (docs.orders.length ? '<h4>Sales orders</h4>' + docTable(docs.orders, ['Order', 'Date', 'Total', 'Status'], function (d) { return [esc(d.number), date(d.date), money(d.total), statusPill(d.status)]; }, '') : '');
    }
    return c.interactions.length ? '<div class="timeline">' + c.interactions.map(function (i) {
      return '<div class="tl t-' + i.type + '"><div class="dot">' + (ICON[i.type] || '•') + '</div><div><div class="what">' + LABEL[i.type] + (i.amount != null ? ' <span class="pill ok">' + money(i.amount) + '</span>' : '') + (i.next_date ? ' <span class="pill due">Follow up ' + date(i.next_date) + '</span>' : '') + '</div><p>' + esc(i.summary) + '</p><div class="muted small">' + esc(i.by_name || '') + ' &middot; ' + when(i.at) + '</div></div></div>';
    }).join('') + '</div>' : '<div class="empty">Nothing logged yet. Tell Claude what happened and it will add it here.</div>';
  }

  function customerScreen(mobile) {
    var my = seq;
    return api('GET', '/api/customers/' + mobile).then(function (r) {
      if (my !== seq) return;
      var c = r.customer, docs = r.docs;
      var place = [c.city, c.state].filter(Boolean).join(', ') + (c.pincode ? ' ' + c.pincode : '');
      var count = { invoices: docs.invoices.length, quotes: docs.quotes.length, log: c.interactions.length };
      view.innerHTML = '<a class="btn ghost sm back" href="#customers">&larr; All customers</a>' +
        '<div class="card"><div class="between"><div class="smain">' + avatar(c.name, true) + '<div><h2>' + esc(c.name) + '</h2><div>' + esc(c.company || '') + '</div><div class="cmeta">' + typePill(c.buyer_type) + ' ' + zohoChip(c) + '</div></div></div>' +
        '<div><button class="btn" id="refresh" type="button">Refresh from Zoho</button><div class="muted small">' + (c.zoho_checked_at ? 'Last read ' + when(c.zoho_checked_at) : 'Never read') + '</div></div></div>' +
        facts([['Mobile', c.mobile], ['Address', c.address], ['City / state', place], ['GST', c.gstin], ['Email', c.email], ['What they do', c.about], ['Looking for', c.looking_for], ['For', c.application], ['Cell type / size', c.cell_format], ['Quantity', c.monthly_volume], ['How soon', nice(c.urgency)]]) +
        (c.contacts.length ? '<h4>People there</h4>' + c.contacts.map(function (k) { return '<div class="small"><b>' + esc(k.name) + '</b>' + (k.role ? ' (' + esc(k.role) + ')' : '') + ' &middot; ' + esc(k.mobile) + (k.email ? ' &middot; ' + esc(k.email) : '') + (me.role === 'admin' ? ' &middot; <a href="#" data-rmc="' + k.mobile + '" data-name="' + esc(k.name) + '">remove</a>' : '') + '</div>'; }).join('') : '') +
        (c.files.length ? '<h4>Files</h4>' + c.files.map(function (f) { return '<div class="small"><a href="/api/files/' + f.id + '?download=1" download>' + esc(f.name) + '</a>' + (f.note ? ' <span class="muted">' + esc(f.note) + '</span>' : '') + '</div>'; }).join('') : '') + '</div>' +
        '<div class="card"><div class="seg" id="seg">' + [['invoices', 'Invoices'], ['quotes', 'Quotes'], ['log', 'Log']].map(function (t) { return '<button class="segb' + (tab === t[0] ? ' on' : '') + '" data-v="' + t[0] + '" type="button">' + t[1] + ' (' + count[t[0]] + ')</button>'; }).join('') + '</div><div id="tabBody">' + tabHtml(c, docs) + '</div></div>' +
        (me.role === 'admin' ? '<div class="card" style="border-color:#fecaca"><div class="between"><div class="muted small">Admin only. Deletes this customer and their log for good. Zoho Books is not touched.</div><button class="btn bad sm" id="delCust" type="button">Delete customer</button></div></div>' : '');
      $('seg').addEventListener('click', function (e) {
        var b = e.target.closest('[data-v]'); if (!b) return; tab = b.dataset.v;
        $('seg').querySelectorAll('.segb').forEach(function (x) { x.classList.toggle('on', x === b); }); $('tabBody').innerHTML = tabHtml(c, docs);
      });
      $('refresh').addEventListener('click', function () {
        var btn = $('refresh'); btn.disabled = true; btn.textContent = 'Reading Zoho...';
        api('POST', '/api/customers/' + c.mobile + '/refresh', {}).then(function (x) { toast(x.found ? 'Updated from Zoho' : 'Not found in Zoho Books'); return customerScreen(mobile); })
          .catch(function (e) { btn.disabled = false; btn.textContent = 'Refresh from Zoho'; fail(e); });
      });
      view.querySelectorAll('[data-rmc]').forEach(function (b) { b.addEventListener('click', function (e) {
        e.preventDefault();
        if (window.confirm('Remove ' + b.dataset.name + ' from this customer\'s contacts?')) api('DELETE', '/api/customers/' + c.mobile + '/contacts/' + b.dataset.rmc, {}).then(function () { toast('Contact removed'); return customerScreen(mobile); }).catch(fail);
      }); });
      if ($('delCust')) $('delCust').addEventListener('click', function () {
        var typed = window.prompt('This permanently deletes ' + c.name + ' and their whole log.\nTo confirm, type their mobile number (' + c.mobile + '):');
        if (typed == null) return;
        api('DELETE', '/api/customers/' + c.mobile, { confirm: typed.replace(/\D/g, '').slice(-10) }).then(function () { toast('Customer deleted'); location.hash = 'customers'; }).catch(fail);
      });
    });
  }

  // ---------- Zoho Books (admin only) ----------
  function zohoScreen(message) {
    var my = seq;
    return api('GET', '/api/zoho').then(function (z) {
      if (my !== seq) return;
      view.innerHTML = '<div class="card"><h2>Zoho Books</h2>' + (message ? '<div class="banner">' + esc(message) + '</div>' : '') +
        '<div>' + (z.connected ? pill('Connected', 'ok') + ' ' + esc(z.organization) : pill('Not connected', 'off')) + '</div><div class="muted">The CRM only reads from Zoho Books: customers, invoices, quotes and sales orders.</div>' +
        '<ol class="small"><li>Open <b>api-console.zoho.in</b> and choose <b>Add Client</b>, then <b>Server-based Applications</b>.</li><li>Client name: <b>Arambhika CRM</b>. Homepage: <b>' + esc(location.origin) + '</b></li><li>Authorized Redirect URI: <b>' + esc(z.redirectUri) + '</b></li><li>Copy the Client ID and Client Secret into the boxes below and press Connect. Approve on the Zoho page.</li></ol>' +
        '<form id="zf" class="row"><label>Client ID<input name="clientId" value="' + esc(z.clientId) + '" required autocomplete="off"></label><label>Client Secret<input name="clientSecret" type="password" required autocomplete="off"></label><button class="btn fit" type="submit">Connect</button></form>' +
        (z.connected ? '<div><button class="btn ghost sm" id="zoff" type="button">Disconnect</button></div>' : '') + '</div>';
      $('zf').addEventListener('submit', function (e) { e.preventDefault(); api('POST', '/api/zoho/connect', { clientId: e.target.clientId.value, clientSecret: e.target.clientSecret.value }).then(function (x) { location.assign(x.url); }).catch(fail); });
      if ($('zoff')) $('zoff').addEventListener('click', function () { if (window.confirm('Disconnect Zoho Books? Refresh stops working until you connect again.')) api('POST', '/api/zoho/disconnect', {}).then(function () { return zohoScreen(''); }).catch(fail); });
    });
  }

  // ---------- members (admin only) ----------
  function membersScreen() {
    var my = seq;
    return api('GET', '/api/members').then(function (r) {
      if (my !== seq) return;
      view.innerHTML = '<div class="card"><h2>Team members</h2><div class="muted">Create a person here and give them the username and password. They use these to sign in to the portal and to the MCP, and everything they change is saved under their name.</div>' +
        '<form id="mk" class="row"><label>Name<input name="name" maxlength="60" required></label><label>Username<input name="username" maxlength="40" autocapitalize="none" required></label><label>Password (10+ characters)<input name="password" id="pw" minlength="10" required></label><button class="btn ghost fit" id="gen" type="button">Generate</button><button class="btn fit" type="submit">Create member</button></form><div class="err" id="mkErr"></div><div id="shown"></div></div>' +
        '<div class="card"><h3>Members (' + r.members.length + ')</h3>' + (r.members.length ? '<table><thead><tr><th>Name</th><th>Username</th><th></th></tr></thead><tbody>' + r.members.map(function (m) {
          return '<tr><td><b>' + esc(m.name) + '</b> ' + (m.active ? '' : '<span class="pill off">Switched off</span>') + '</td><td>' + esc(m.username) + '</td><td style="text-align:right"><button class="btn ghost sm" data-setpw="' + m.id + '" data-name="' + esc(m.name) + '" type="button">Set password</button> <button class="btn ghost sm" data-pw="' + m.id + '" data-name="' + esc(m.name) + '" type="button">Generate new</button> <button class="btn ghost sm" data-act="' + m.id + '" data-on="' + (m.active ? 0 : 1) + '" type="button">' + (m.active ? 'Switch off' : 'Switch on') + '</button> <button class="btn ghost sm danger" data-delm="' + m.id + '" data-name="' + esc(m.name) + '" data-user="' + esc(m.username) + '" type="button">Delete</button></td></tr>';
        }).join('') + '</tbody></table>' : '<div class="empty">No members yet.</div>') + '</div>' +
        '<div class="card"><h3>Recent changes</h3>' + (r.activity.length ? r.activity.map(function (a) { return '<div class="muted"><b>' + esc(a.who) + '</b> ' + esc(a.action) + ' &middot; ' + when(a.at) + '</div>'; }).join('') : '<div class="muted">Nothing yet.</div>') + '</div>';
      $('gen').addEventListener('click', function () { $('pw').value = randomPassword(); });
      $('mk').addEventListener('submit', function (e) {
        e.preventDefault(); var f = e.target; $('mkErr').textContent = '';
        var pw = f.password.value, un = f.username.value;
        api('POST', '/api/members', { name: f.name.value, username: un, password: pw }).then(function () {
          return membersScreen().then(function () { $('shown').innerHTML = '<div class="card" style="background:#f0fdfa;border-color:#99f6e4"><b>Created. Share these with ' + esc(f.name.value) + ' now, the password will not be shown again.</b><div>Username: <b>' + esc(un) + '</b></div><div>Password: <b>' + esc(pw) + '</b></div></div>'; });
        }).catch(function (x) { $('mkErr').textContent = x.message; });
      });
      view.addEventListener('click', onMembersClick);
    });
  }
  function onMembersClick(e) {
    var sp = e.target.closest('[data-setpw]'), dm = e.target.closest('[data-delm]');
    if (sp) {
      var typed = window.prompt('Type the new password for ' + sp.dataset.name + ' (at least 10 characters). Their old password stops working.');
      if (typed == null) return;
      if (typed.length < 10) { toast('The password needs at least 10 characters'); return; }
      api('POST', '/api/members/' + sp.dataset.setpw + '/password', { password: typed }).then(function () { return membersScreen(); }).then(function () { $('shown').innerHTML = '<div class="card" style="background:#f0fdfa;border-color:#99f6e4"><b>Password set for ' + esc(sp.dataset.name) + '.</b> Share it with them now: <b>' + esc(typed) + '</b></div>'; window.scrollTo(0, 0); }).catch(fail); return;
    }
    if (dm) {
      var ok = window.prompt('Delete ' + dm.dataset.name + '?\nThey can no longer sign in and disappear from every list. What they did before keeps their name.\n\nTo confirm, type their username (' + dm.dataset.user + '):');
      if (ok == null) return;
      api('DELETE', '/api/members/' + dm.dataset.delm, { confirm: ok.trim() }).then(function () { toast(dm.dataset.name + ' deleted'); return membersScreen(); }).catch(fail); return;
    }
    var p = e.target.closest('[data-pw]'), a = e.target.closest('[data-act]');
    if (p) { var pw = randomPassword(); if (!window.confirm('Set a new password for ' + p.dataset.name + '? Their old password stops working.')) return;
      api('POST', '/api/members/' + p.dataset.pw + '/password', { password: pw }).then(function () { return membersScreen(); }).then(function () { $('shown').innerHTML = '<div class="card" style="background:#f0fdfa;border-color:#99f6e4"><b>New password for ' + esc(p.dataset.name) + ' (shown once):</b> <b>' + esc(pw) + '</b></div>'; window.scrollTo(0, 0); }).catch(fail); return; }
    if (a) api('PATCH', '/api/members/' + a.dataset.act, { active: a.dataset.on === '1' }).then(function () { toast(a.dataset.on === '1' ? 'Switched on' : 'Switched off'); return membersScreen(); }).catch(fail);
  }

  // ---------- connect Claude: one address for everyone ----------
  function connectionScreen() {
    var url = location.origin + '/mcp';
    view.innerHTML = '<div class="card"><h2>Connect Claude</h2><ol><li>In Claude, open <b>Settings, Connectors, Add custom connector</b>.</li><li>Name: <b>Arambhika CRM</b></li><li>Address: <b>' + esc(url) + '</b> <button class="btn sm" data-copy="' + esc(url) + '" type="button">Copy</button></li>' +
      '<li>A sign-in page opens. Type your own CRM <b>username and password</b>, so what you save carries your name.</li><li>Check: ask Claude <i>"who am I on the CRM?"</i></li></ol>' +
      (me.role === 'admin' ? '<div class="muted small">The admin sign-in cannot connect Claude. Create a member for yourself under Members.</div>' : '') + '</div>';
    return Promise.resolve();
  }
  view.addEventListener('click', function (e) { var cp = e.target.closest('[data-copy]'); if (cp && navigator.clipboard) navigator.clipboard.writeText(cp.dataset.copy).then(function () { toast('Copied'); }); });

  // ---------- shell ----------
  function drawTabs() {
    var base = (location.hash.replace(/^#/, '') || 'customers').split('/')[0]; if (base === 'customer') base = 'customers';
    var list = [['customers', 'Customers']].concat(me.role === 'admin' ? [['members', 'Members'], ['zoho', 'Zoho']] : []).concat([['connection', 'Connect Claude']]);
    $('tabs').innerHTML = list.map(function (t) { return '<button class="tab' + (base === t[0] ? ' on' : '') + '" data-tab="' + t[0] + '" type="button">' + esc(t[1]) + '</button>'; }).join('');
  }
  function route() {
    var h = location.hash.replace(/^#/, '') || 'customers', parts = h.split('/');
    seq++; view.removeEventListener('click', onMembersClick);
    drawTabs();
    var arg = decodeURIComponent(parts[1] || '');
    var screen = parts[0] === 'customer' && arg ? customerScreen(arg) : parts[0] === 'connection' ? connectionScreen() : parts[0] === 'members' && me.role === 'admin' ? membersScreen() : parts[0] === 'zoho' && me.role === 'admin' ? zohoScreen(arg) : customersScreen();
    screen.catch(function (e) { view.innerHTML = '<div class="card"><div class="err">' + esc(e.message) + '</div></div>'; });
  }
  $('tabs').addEventListener('click', function (e) { var b = e.target.closest('[data-tab]'); if (!b) return; location.hash = b.dataset.tab; });
  // a row with data-go opens that page
  view.addEventListener('click', function (e) { if (e.target.closest('a, button, summary, select, input')) return; var g = e.target.closest('[data-go]'); if (g) location.hash = g.dataset.go; });
  $('out').addEventListener('click', function () { api('POST', '/api/auth/logout', {}).then(function () { location.replace('/login.html'); }); });
  window.addEventListener('hashchange', route);
  api('GET', '/api/me').then(function (r) { me = r.user; $('who').textContent = me.name + (me.role === 'admin' ? ' (admin)' : ''); route(); }).catch(fail);
})();

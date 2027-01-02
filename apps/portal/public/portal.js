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
  // a past day chosen top right: everything shown comes from that day's snapshot, and nothing can be changed
  var day = '';
  function api(method, url, body) {
    if (day && method !== 'GET' && url.indexOf('/api/auth/') !== 0) return Promise.reject(new Error('This is a past day: choose Today to change things'));
    if (day && method === 'GET' && /^\/api\/(planner|customers)(\/\d+)?(\?|$)/.test(url)) url += (url.indexOf('?') < 0 ? '?' : '&') + 'day=' + day;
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
  function pill(t, tone) { return '<span class="pill ' + (tone || '') + '">' + esc(t) + '</span>'; }
  function facts(list) { return '<div class="facts">' + list.filter(function (f) { return f[1]; }).map(function (f) { return '<div class="fact"><small>' + esc(f[0]) + '</small><b>' + esc(f[1]) + '</b></div>'; }).join('') + '</div>'; }
  function debounce(input, fn) { var t; input.addEventListener('input', function () { clearTimeout(t); t = setTimeout(fn, 250); }); }

  // ---------- customers ----------
  var COLORS = ['#0f766e', '#2563eb', '#c2410c', '#7c3aed', '#be185d', '#15803d', '#b45309', '#0e7490'];
  function colorOf(s) { var h = 0; String(s || '?').split('').forEach(function (c) { h = (h * 31 + c.charCodeAt(0)) >>> 0; }); return COLORS[h % COLORS.length]; }
  function avatar(name, big) { var n = String(name || '?').trim(); return '<span class="avatar' + (big ? ' big' : '') + '" style="background:' + colorOf(n) + '">' + esc(n.split(/\s+/).slice(0, 2).map(function (w) { return w[0]; }).join('').toUpperCase()) + '</span>'; }
  function typePill(t) { return t === 'trader' ? '<span class="pill trader">Trader</span>' : t === 'oem' ? '<span class="pill oem">OEM</span>' : ''; }
  function zohoChip(c) { return c.zoho_status === 'created' ? '<span class="pill ok">In Zoho</span>' : c.zoho_status === 'not_created' ? '<span class="pill off">Not in Zoho</span>' : '<span class="pill grey">Zoho ?</span>'; }

  var listState = { q: '', buyer: '', state: '', sort: '' };
  var SORTS = [['', 'Last updated'], ['invoice', 'Latest invoice'], ['quote', 'Latest quote'], ['due', 'Amount to collect'], ['log', 'Latest log'], ['name', 'Name A to Z']];
  function customersScreen() {
    var my = seq;
    var qs = ['q', 'buyer', 'state', 'sort'].map(function (k) { return k + '=' + encodeURIComponent(listState[k]); }).join('&');
    return api('GET', '/api/customers?' + qs).then(function (r) {
      if (my !== seq) return;
      var rows = r.customers, opt = r.options;
      view.innerHTML = '<div class="card"><div class="between"><h2>Customers</h2><div><span class="muted">' + rows.length + ' shown</span> <button class="btn sm" id="syncBtn" type="button">&#8635; Refresh from Zoho</button></div></div><div id="syncBox"></div>' +
        '<div class="row"><label>Search<input id="q" value="' + esc(listState.q) + '" placeholder="Name, mobile, company, city, anything in their log"></label>' +
        '<label>State<select id="st"><option value="">All states</option>' + opt.states.map(function (s) { return '<option value="' + esc(s.state) + '"' + (listState.state.toLowerCase() === s.state.toLowerCase() ? ' selected' : '') + '>' + esc(s.state) + ' (' + s.n + ')</option>'; }).join('') + '</select></label>' +
        '<label>Type<select id="buyer"><option value="">Trader or OEM</option>' + opt.buyer_types.filter(function (b) { return b !== 'unknown'; }).map(function (b) { return '<option value="' + b + '"' + (listState.buyer === b ? ' selected' : '') + '>' + nice(b) + '</option>'; }).join('') + '</select></label>' +
        '<label>Sort by<select id="sort">' + SORTS.map(function (o) { return '<option value="' + o[0] + '"' + (listState.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label></div>' +
        (rows.length ? '<div class="clist">' + rows.map(function (c) {
          return '<div class="srow" data-go="customer/' + c.mobile + '"><div class="smain">' + avatar(c.name) + '<div><b>' + esc(c.name) + '</b><div class="muted small">' + esc(c.company || '') + '</div><div class="cmeta">' + typePill(c.buyer_type) + ' ' + zohoChip(c) + '</div></div></div>' +
            '<div>' + esc([c.city, c.state].filter(Boolean).join(', ')) + '</div><div>' + esc(c.mobile) + '</div>' +
            '<div class="muted small">' + (c.last_invoice ? '<div>Invoice ' + date(c.last_invoice) + (c.due > 0 ? ' &middot; <b>' + money(c.due) + ' due</b>' : '') + '</div>' : '') + (c.last_quote ? '<div>Quote ' + date(c.last_quote) + '</div>' : '') + (c.last_at ? 'Last log ' + ago(c.last_at).toLowerCase() : 'No log yet') + (c.next_follow_up ? '<div>Follow up ' + date(c.next_follow_up) + '</div>' : '') + '</div></div>';
        }).join('') + '</div>' : '<div class="empty">No customers match.</div>') + '</div>';
      $('syncBtn').addEventListener('click', function () { $('syncBtn').disabled = true; api('POST', '/api/sync', {}).then(function (x) { showSync(x, true); }).catch(function (e) { $('syncBtn').disabled = false; fail(e); }); });
      api('GET', '/api/sync').then(function (x) { showSync(x, x.running); }).catch(function () {});
      var q = $('q');
      debounce(q, function () { listState.q = q.value; customersScreen().then(function () { var n = $('q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); });
      [['st', 'state'], ['buyer', 'buyer'], ['sort', 'sort']].forEach(function (p) { $(p[0]).addEventListener('change', function (e) { listState[p[1]] = e.target.value; customersScreen(); }); });
    });
  }

  // how far a refresh has got. watching: we saw it running, so redraw the list when it ends
  var syncTimer;
  function showSync(x, watching) {
    clearTimeout(syncTimer);
    var box = $('syncBox'), btn = $('syncBtn'); if (!box || !btn) return;
    btn.disabled = x.running;
    if (x.running) {
      box.innerHTML = '<div class="small"><b>' + x.percent + '%</b> ' + esc(x.step) + '</div><div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + x.percent + '"><b style="width:' + x.percent + '%"></b></div>';
      syncTimer = setTimeout(function () { api('GET', '/api/sync').then(function (y) { showSync(y, true); }).catch(fail); }, 1000);
      return;
    }
    var l = x.last, text = !l ? '' : l.error ? 'Last refresh stopped: ' + l.error : 'Last refreshed ' + when(l.at) + ': ' + l.added + ' new customers, ' + l.documents + ' invoices, quotes and orders.';
    box.innerHTML = '<div class="muted small">' + esc(text) + '</div>';
    if (watching) { toast(l && l.error ? 'Refresh stopped' : '100% - refreshed from Zoho'); customersScreen(); }
  }

  // ---------- one customer: details, then three tabs ----------
  var tab = 'invoices';
  // each row opens to show the lines, read from Zoho the first time it is opened
  function docTable(list, kind, row, empty) {
    return list.length ? '<div class="dtable">' + list.map(function (d) {
      return '<details class="doc" data-kind="' + kind + '" data-number="' + esc(d.number) + '"><summary><div class="drow"><b>' + esc(d.number) + '</b>' + row(d).map(function (x) { return '<span>' + x + '</span>'; }).join('') + '<span class="dmore">Details</span></div></summary><div class="dbody"></div></details>';
    }).join('') + '</div>' : '<div class="empty">' + empty + '</div>';
  }
  function docDetail(d) {
    var sums = [['Items total', d.sub_total], ['Discount', -d.discount], ['Tax', d.tax], ['Shipping', d.shipping], ['Adjustment', d.adjustment]].filter(function (x) { return x[1]; });
    return '<div style="overflow-x:auto"><table><thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>' + d.items.map(function (l) {
      return '<tr><td>' + esc(l.name || l.description) + (l.name && l.description ? '<div class="muted small">' + esc(l.description) + '</div>' : '') + '</td><td>' + l.quantity + (l.unit ? ' ' + esc(l.unit) : '') + '</td><td>' + money(l.rate) + '</td><td>' + money(l.total) + '</td></tr>';
    }).join('') + '</tbody></table></div><div class="dsum">' + sums.map(function (x) { return '<div>' + x[0] + ': ' + money(x[1]) + '</div>'; }).join('') + '<div><b>Total: ' + money(d.total) + '</b></div></div>' + (d.notes ? '<div class="muted small">' + esc(d.notes) + '</div>' : '');
  }
  function openDoc(mobile, el) {
    if (!el.open || el.dataset.loaded) return;
    el.dataset.loaded = '1';
    var body = el.querySelector('.dbody'); body.innerHTML = '<div class="muted small">Reading from Zoho...</div>';
    api('GET', '/api/customers/' + mobile + '/docs/' + el.dataset.kind + '?number=' + encodeURIComponent(el.dataset.number))
      .then(function (d) { body.innerHTML = docDetail(d); })
      .catch(function (e) { delete el.dataset.loaded; body.innerHTML = '<div class="small">' + esc(e.message) + '</div>'; });
  }
  var statusPill = function (s) { var tone = /paid|accepted|invoiced|closed|fulfilled/.test(s) && !/unpaid|partially/.test(s) ? 'ok' : /overdue|void|declined/.test(s) ? 'off' : 'info'; return s ? pill(s.replace(/_/g, ' '), tone) : ''; };

  function tabHtml(c, docs) {
    var none = c.zoho_status === 'not_created' ? 'This mobile number was not found in Zoho Books.' : c.zoho_checked_at ? 'Nothing in Zoho Books.' : 'Not read from Zoho yet. Press Refresh from Zoho.';
    if (tab === 'invoices') {
      var due = docs.invoices.reduce(function (s, d) { return s + (d.status === 'void' || d.status === 'draft' ? 0 : d.balance); }, 0);
      return (docs.invoices.length ? '<div><b>Still to collect: ' + money(due) + '</b></div>' : '') + docTable(docs.invoices, 'invoice', function (d) { return [date(d.date), money(d.total), d.balance > 0 ? '<b>' + money(d.balance) + ' due' + (d.dueDate ? ' by ' + date(d.dueDate) : '') + '</b>' : '', statusPill(d.status)]; }, none);
    }
    if (tab === 'quotes') {
      return docTable(docs.quotes, 'quote', function (d) { return [date(d.date), money(d.total), d.expiry ? 'valid till ' + date(d.expiry) : '', statusPill(d.status)]; }, none) +
        (docs.orders.length ? '<h4>Sales orders</h4>' + docTable(docs.orders, 'order', function (d) { return [date(d.date), money(d.total), statusPill(d.status)]; }, '') : '');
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
        '</div>' +
        '<div class="card"><div class="seg" id="seg">' + [['invoices', 'Invoices'], ['quotes', 'Quotes'], ['log', 'Log']].map(function (t) { return '<button class="segb' + (tab === t[0] ? ' on' : '') + '" data-v="' + t[0] + '" type="button">' + t[1] + ' (' + count[t[0]] + ')</button>'; }).join('') + '</div><div id="tabBody">' + tabHtml(c, docs) + '</div></div>' +
        (me.role === 'admin' ? '<div class="card" style="border-color:#fecaca"><div class="between"><div class="muted small">Admin only. Deletes this customer and their log for good. Zoho Books is not touched.</div><button class="btn bad sm" id="delCust" type="button">Delete customer</button></div></div>' : '');
      $('seg').addEventListener('click', function (e) {
        var b = e.target.closest('[data-v]'); if (!b) return; tab = b.dataset.v;
        $('seg').querySelectorAll('.segb').forEach(function (x) { x.classList.toggle('on', x === b); }); $('tabBody').innerHTML = tabHtml(c, docs);
      });
      // "toggle" does not bubble, so it is caught on the way down
      $('tabBody').addEventListener('toggle', function (e) { if (e.target.classList.contains('doc')) openDoc(c.mobile, e.target); }, true);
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
        '<div>' + (z.connected ? pill('Connected', 'ok') + ' ' + esc(z.organization) : pill('Not connected', 'off')) + '</div><div class="muted">The CRM only reads from Zoho Books. Press Refresh from Zoho on the customer list to bring in new customers, invoices, quotes and sales orders.</div>' +
        (z.sync ? '<div class="muted small">Last pull ' + when(z.sync.at) + (z.sync.error ? '. Problem: ' + esc(z.sync.error) : ': ' + z.sync.added + ' new customers, ' + z.sync.documents + ' documents') + '</div>' : '') +
        '<ol class="small"><li>Open <b>api-console.zoho.in</b> and choose <b>Add Client</b>, then <b>Server-based Applications</b>.</li><li>Client name: <b>Arambhika CRM</b>. Homepage: <b>' + esc(location.origin) + '</b></li><li>Authorized Redirect URI: <b>' + esc(z.redirectUri) + '</b></li><li>Copy the Client ID and Client Secret into the boxes below and press Connect. Approve on the Zoho page.</li></ol>' +
        '<form id="zf" class="row"><label>Client ID<input name="clientId" value="' + esc(z.clientId) + '" required autocomplete="off"></label><label>Client Secret<input name="clientSecret" type="password" required autocomplete="off"></label><button class="btn fit" type="submit">Connect</button></form>' +
        (z.connected ? '<div class="banner">The Battery Planner reads purchase bills. If it says bills are not allowed, press <b>Approve again</b> and accept on the Zoho page. <button class="btn sm" id="zre" type="button">Approve again</button></div><div><button class="btn ghost sm" id="zoff" type="button">Disconnect</button></div>' : '') + '</div>';
      $('zf').addEventListener('submit', function (e) { e.preventDefault(); api('POST', '/api/zoho/connect', { clientId: e.target.clientId.value, clientSecret: e.target.clientSecret.value }).then(function (x) { location.assign(x.url); }).catch(fail); });
      if ($('zre')) $('zre').addEventListener('click', function () { api('POST', '/api/zoho/reapprove', {}).then(function (x) { location.assign(x.url); }).catch(fail); });
      if ($('zoff')) $('zoff').addEventListener('click', function () { if (window.confirm('Disconnect Zoho Books? Refresh stops working until you connect again.')) api('POST', '/api/zoho/disconnect', {}).then(function () { return zohoScreen(''); }).catch(fail); });
    });
  }

  // ---------- connect Claude: one address for everyone ----------
  function connectionScreen() {
    var url = location.origin + '/mcp';
    view.innerHTML = '<div class="card"><h2>Connect Claude</h2><ol><li>In Claude, open <b>Settings, Connectors, Add custom connector</b>.</li><li>Name: <b>Arambhika CRM</b></li><li>Address: <b>' + esc(url) + '</b> <button class="btn sm" data-copy="' + esc(url) + '" type="button">Copy</button></li>' +
      '<li>A sign-in page opens. Type your CRM <b>username and password</b>.</li><li>Check: ask Claude <i>"who am I on the CRM?"</i></li></ol></div>';
    return Promise.resolve();
  }
  view.addEventListener('click', function (e) { var cp = e.target.closest('[data-copy]'); if (cp && navigator.clipboard) navigator.clipboard.writeText(cp.dataset.copy).then(function () { toast('Copied'); }); });

  // ---------- shell ----------
  // one screen, Customers. Everything else sits under Settings, top right.
  function drawMenu() {
    var list = (me.role === 'admin' ? [['zoho', 'Zoho Books']] : []).concat([['connection', 'Connect Claude']]);
    $('menu').innerHTML = list.map(function (t) { return '<a href="#' + t[0] + '">' + esc(t[1]) + '</a>'; }).join('');
  }
  function openMenu(on) { $('menu').hidden = !on; $('gear').setAttribute('aria-expanded', String(on)); }
  function openDownloads(on) { $('dlmenu').hidden = !on; $('dl').setAttribute('aria-expanded', String(on)); }
  $('dl').addEventListener('click', function (e) { e.stopPropagation(); openMenu(false); openDownloads($('dlmenu').hidden); });
  $('gear').addEventListener('click', function (e) { e.stopPropagation(); openDownloads(false); openMenu($('menu').hidden); });
  document.addEventListener('click', function () { openMenu(false); openDownloads(false); });
  function route() {
    var h = location.hash.replace(/^#/, '') || 'customers', parts = h.split('/');
    seq++;
    drawMenu(); openMenu(false);
    var tabOn = parts[0] === 'planner' ? 'planner' : parts[0] === 'zoho' || parts[0] === 'connection' ? '' : 'customers';
    ['customers', 'planner'].forEach(function (t) { $('t-' + t).classList.toggle('on', t === tabOn); });
    document.body.classList.toggle('wide', tabOn === 'planner');
    var my = seq;
    var arg = decodeURIComponent(parts[1] || '');
    var screen = parts[0] === 'planner' ? window.plannerScreen({ view: view, api: api, toast: toast, fail: fail, when: when, still: function () { return function () { return my === seq; }; } }) : parts[0] === 'customer' && arg ? customerScreen(arg) : parts[0] === 'connection' ? connectionScreen() : parts[0] === 'zoho' && me.role === 'admin' ? zohoScreen(arg) : customersScreen();
    return screen.catch(function (e) { view.innerHTML = '<div class="card"><div class="err">' + esc(e.message) + '</div></div>'; });
  }
  // a row with data-go opens that page
  view.addEventListener('click', function (e) { if (e.target.closest('a, button, summary, select, input')) return; var g = e.target.closest('[data-go]'); if (g) location.hash = g.dataset.go; });
  $('out').addEventListener('click', function () { api('POST', '/api/auth/logout', {}).then(function () { location.replace('/login.html'); }); });
  window.addEventListener('hashchange', route);
  var dmy = function (d) { return d.split('-').reverse().join('-'); };
  api('GET', '/api/snapshots').then(function (r) {
    $('day').insertAdjacentHTML('beforeend', r.days.map(function (x) { return '<option value="' + esc(x.day) + '">' + dmy(x.day) + '</option>'; }).join(''));
  }).catch(function () {});
  $('day').addEventListener('change', function (e) {
    day = e.target.value;
    document.body.classList.toggle('past', !!day);
    $('pastbar').hidden = !day;
    $('pastbar').textContent = day ? 'Showing ' + dmy(day) + ' as it was. Read only.' : '';
    route();
  });
  api('GET', '/api/me').then(function (r) { me = r.user; route(); }).catch(fail);
})();

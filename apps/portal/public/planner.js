// The Battery Planner page. View only: everything on it is added through Claude or read from Zoho Books.
(function () {
  'use strict';
  var h, data, timer, opened = {}, filter = 'active', pick = '', cat = '';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var num = function (n) { return Number(Number(n || 0).toFixed(2)).toLocaleString('en-IN'); };
  var money = function (n) { return '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 }); };
  var day = function (d) { var p = String(d || '').split('-'); return p.length === 3 ? p[2] + '-' + p[1] + '-' + p[0] : ''; };
  var item = function (id) { return id ? data.items[id] : null; };
  var orphan = function (t) { return '<span class="orph">Orphan' + (t ? ': ' + esc(t) : '') + '</span>'; };
  var zlink = function (i) { return '<a class="zl" href="https://books.zoho.in/app#/inventory/items/' + encodeURIComponent(i.zoho_item_id) + '" target="_blank" rel="noopener">🔗 ' + esc(i.sku || 'Zoho item') + '</a>'; };
  function table(heads, rows) { return '<div class="scroll"><table class="pt"><tr>' + heads.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr>' + rows.map(function (r) { return '<tr' + (r.cls ? ' class="' + r.cls + '"' : '') + (r.attr || '') + '>' + (r.cells || r).map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</table></div>'; }
  var vs = function (v) { return v == null ? '' : v < 0 ? '<span class="down">▼ ' + num(-v) + '% below ARB</span>' : v > 0 ? '<span class="up">▲ ' + num(v) + '% above ARB</span>' : '<span class="muted">same as ARB</span>'; };
  var change = function (now, was) { return now === was ? '<span class="muted">no change</span>' : now < was ? '<span class="down">▼ ' + ((was - now) / was * 100).toFixed(1) + '%</span>' : '<span class="up">▲ ' + ((now - was) / was * 100).toFixed(1) + '%</span>'; };
  
  // is this part enough for the target (or, with no target, for at least one pack)?
  function partState(b, p) {
    if (!p.tracked) return 'off';
    if (p.options.every(function (o) { return !item(o.general) && !item(o.premium); })) return 'orphan';
    var short = p.options.some(function (o) {
      var g = item(o.general), pr = item(o.premium);
      if (o.share <= 0) return false;
      return (g ? g.stock : 0) + (pr ? pr.stock : 0) < p.qty * Math.max(1, b.target) * o.share / 100 - 1e-9;
    });
    if (short) return 'short';
    return p.options.some(function (o) { return !item(o.general) && !item(o.premium); }) ? 'orphan' : 'ok';
  }

  function buyerLines(i) {
    if (!i.buyers.length) return '<div class="pl find"><span>No supplier yet</span></div>';
    var low = Math.min.apply(null, i.buyers.filter(function (b) { return b.price > 0; }).map(function (b) { return b.price; }));
    return i.buyers.map(function (b, n) {
      if (b.price == null) return '<div class="pl find"><span>' + (n + 1) + '. ' + esc(b.name) + ' <span class="bm">Benchmark</span></span><span>Price to find out</span></div>';
      var last = b.history[b.history.length - 1];
      var note = last ? (b.previous != null ? 'was ' + money(b.previous) + ' ' + change(b.price, b.previous) : 'bought ' + day(last.date)) : 'quote only, never bought';
      return '<div class="pl' + (b.benchmark ? ' isarb' : b.vs_benchmark < 0 ? ' cheap' : '') + '" data-open="buyer" data-item="' + i.id + '" data-who="' + esc(b.name) + '"><span>' + (n + 1) + '. ' + esc(b.name) + (b.benchmark ? ' <span class="bm">Benchmark</span>' : '') + (b.in_zoho ? '' : ' ' + orphan()) + '<small>' + note + '</small></span><b>' + money(b.price) + '</b><span class="d">' +
        (b.benchmark ? '' : b.vs_benchmark != null ? (b.vs_benchmark < 0 ? '<span class="down">▼ ' + num(-b.vs_benchmark) + '%</span>' : b.vs_benchmark > 0 ? '<span class="up">▲ ' + num(b.vs_benchmark) + '%</span>' : '=') : b.price === low ? 'lowest' : '') + '</span></div>';
    }).join('');
  }

  function grade(i, title, premium) {
    if (!i && premium) return '';
    return '<div class="grade' + (premium ? ' prem' : '') + '">' + (title ? '<span class="gt">' + title + '</span>' : '') +
      (i ? '<div class="iname">' + esc(i.name) + '</div><div>' + zlink(i) + '</div><div class="ifacts">' + [['MOQ', i.sale_moq ? num(i.sale_moq) + ' ' + esc(i.unit) : '–'], ['Stock', num(i.stock) + ' ' + esc(i.unit)], ['Buying', i.cost ? money(i.cost) : '–'], ['Selling', i.rate ? money(i.rate) : '–']].map(function (x) { return '<span><small>' + x[0] + '</small><b>' + x[1] + '</b></span>'; }).join('') + '</div><button type="button" class="det" data-open="item" data-item="' + i.id + '">ⓘ Item details</button><div class="suph">Suppliers' + (i.buyers.length ? ' (' + i.buyers.length + ')' : '') + '</div>' + buyerLines(i)
        : '<div>' + orphan('no Zoho item linked') + '</div><span class="muted small">Stock unknown, not counted</span>') + '</div>';
  }

  function partRow(b, p) {
    var key = b.id + '/' + p.name, state = partState(b, p);
    var moqs = [];
    p.options.forEach(function (o) { [o.general, o.premium].forEach(function (id) { if (item(id) && item(id).sale_moq > 0) moqs.push(item(id).sale_moq); }); });
    var moq = moqs.length ? Math.min.apply(null, moqs) : 0;
    // cost and selling price per unit of the item used (general first); a range where materials differ
    var used = p.options.map(function (o) { return item(o.general) || item(o.premium); }).filter(Boolean);
    var price = function (key) {
      var v = used.map(function (i) { return i[key]; }).filter(function (x) { return x > 0; });
      if (!v.length) return '–';
      var lo = Math.min.apply(null, v), hi = Math.max.apply(null, v);
      return lo === hi ? money(lo) : money(lo) + '–' + num(hi);
    };
    var stock = p.options.reduce(function (t, o) { return t + [o.general, o.premium].reduce(function (s, id) { return s + (item(id) ? item(id).stock : 0); }, 0); }, 0);
    return '<details class="p' + (p.tracked ? '' : ' untracked') + '" data-key="' + esc(key) + '"' + (opened[key] ? ' open' : '') + '><summary><span class="pn">' + esc(p.name) + '</span><span class="pq" data-l="Per battery">' + num(p.qty) + ' ' + esc(p.unit) + '</span><span class="pq" data-l="MOQ">' + (moq ? num(moq) + ' ' + esc(p.unit) : '–') + '</span>' +
      '<span class="pq" data-l="Cost">' + price('cost') + '</span><span class="pq" data-l="Selling">' + price('rate') + '</span>' +
      '<span class="state ' + state + '">' + { ok: 'OK', short: 'Short', orphan: 'Orphan', off: 'Off' }[state] + '</span>' +
      '<button type="button" class="trk' + (p.tracked ? ' on' : '') + '" role="switch" aria-checked="' + p.tracked + '" data-track="' + p.id + '" aria-label="Track ' + esc(p.name) + '" title="' + (p.tracked ? 'Tracked: counted in packs and orders' : 'Not tracked') + '"><i></i></button></summary><div class="pbody">' +
      '<div class="totals"><span>Per battery <b>' + num(p.qty) + ' ' + esc(p.unit) + '</b></span><span>Needed for ' + num(b.target) + ' packs <b>' + num(p.qty * b.target) + '</b></span><span>Total in stock <b>' + num(stock) + '</b></span></div><div class="opts">' +
      p.options.map(function (o) {
        return '<div class="opt">' + (o.material ? '<div class="oname"><b>' + esc(o.material) + '</b><span class="share">' + num(o.share) + '%</span></div>' : '') + grade(item(o.premium), '★ Premium', true) + grade(item(o.general), o.premium ? 'General' : '', false) + '</div>';
      }).join('') + '</div></div></details>';
  }

  // a part's category comes from its linked items; with none linked it is an orphan
  function categoryOf(p) {
    var linked = [];
    p.options.forEach(function (o) { [o.general, o.premium].forEach(function (id) { if (item(id)) linked.push(item(id)); }); });
    var c = linked.map(function (i) { return i.category; }).filter(Boolean)[0];
    return !linked.length ? { name: 'Orphan', rank: 2e9 } : c ? { name: c.name, rank: c.rank } : { name: 'No category', rank: 1e9 };
  }
  // parts under their category, in the shop's order; parts with no Zoho item together at the end
  function grouped(b) {
    var groups = {}, list = [];
    b.parts.forEach(function (p) {
      var c = categoryOf(p);
      if (cat && c.name !== cat) return;
      var g = groups[c.name];
      if (!g) { g = groups[c.name] = { name: c.name, rank: c.rank, parts: [] }; list.push(g); }
      g.parts.push(p);
    });
    return list.sort(function (a, c) { return a.rank - c.rank; }).map(function (g) {
      return '<div class="pcat' + (g.name === 'Orphan' ? ' lost' : '') + '">' + esc(g.name) + ' <span>' + g.parts.length + '</span></div>' + g.parts.map(function (p) { return partRow(b, p); }).join('');
    }).join('');
  }
  // which Zoho collection the battery belongs to, or orphan
  function linkSelect(b) {
    var found = data.collections.filter(function (c) { return c.id === b.collection_id || c.name.toLowerCase() === String(b.collection).toLowerCase(); })[0];
    var opt = function (v, label, on) { return '<option value="' + esc(v) + '"' + (on ? ' selected' : '') + '>' + esc(label) + '</option>'; };
    return '<select class="link' + (b.collection ? '' : ' none') + '" data-link="' + b.id + '" aria-label="Zoho collection for ' + esc(b.name) + '" title="Zoho collection">' + opt('', 'Orphan', !b.collection) +
      (b.collection && !found ? opt(b.collection, b.collection + ' (not in Zoho)', true) : '') + data.collections.map(function (c) { return opt(c.id, '🔗 ' + c.name, found && found.id === c.id); }).join('') + '</select>';
  }
  function saveBattery(id, body, done) { return h.api('POST', '/api/planner/battery/' + id + '/details', body).then(load).then(done).catch(h.fail); }
  function renamePop(b) {
    show('Rename battery', '<form id="rn" class="row"><label>Name<input name="n" maxlength="100" value="' + esc(b.name) + '" required></label><button class="btn fit" type="submit">Save</button></form>');
    $('rn').addEventListener('submit', function (e) { e.preventDefault(); saveBattery(b.id, { name: e.target.n.value }, function () { h.toast('Renamed'); }); });
  }
  // the HTML is shown in a sandboxed frame, so any script in it does not run
  function infoPop(b, editing) {
    editing = editing || !b.info;
    show(b.name, editing ? '<form id="inf"><label>Info (HTML)<textarea name="t" rows="10" maxlength="20000" spellcheck="false" placeholder="&lt;b&gt;BMS&lt;/b&gt; 16S 50A&#10;&lt;ul&gt;&lt;li&gt;Box size 220 x 185 mm&lt;/li&gt;&lt;/ul&gt;">' + esc(b.info) + '</textarea></label><button class="btn sm" type="submit">Save</button></form>'
      : '<iframe id="infv" class="infv" sandbox="allow-popups allow-popups-to-escape-sandbox" title="Battery info"></iframe><div><button class="btn ghost sm" type="button" id="infe">Edit</button></div>');
    if (!editing) {
      $('infv').srcdoc = '<base target="_blank"><style>body{font:14px system-ui,sans-serif;color:#1f2937;margin:10px}img,table{max-width:100%}td,th{border:1px solid #e2e8f0;padding:4px 8px}table{border-collapse:collapse}</style>' + b.info;
      $('infe').addEventListener('click', function (e) { e.stopPropagation(); infoPop(b, true); });
    } else $('inf').addEventListener('submit', function (e) {
      e.preventDefault();
      var text = e.target.t.value;
      saveBattery(b.id, { info: text }, function () { h.toast('Saved'); var now = data.batteries.filter(function (x) { return x.id === b.id; })[0]; if (now && now.info) infoPop(now); });
    });
  }

  var count = function (n) { return n == null ? '–' : num(n); };
  var countNote = function (n, missing) { return n == null ? (missing.length ? missing.length + ' tracked part' + (missing.length > 1 ? 's' : '') + ' not available' : 'nothing tracked') : 'battery packs'; };

  function lane(b) {
    var level = b.premium == null ? 0 : b.target ? Math.min(100, Math.round(b.premium / b.target * 100)) : b.premium ? 100 : 0;
    var short = b.parts.filter(function (p) { return partState(b, p) === 'short'; }).length;
    var list = visible(), at = list.indexOf(b);
    var bar = '<div class="lbar"><button type="button" class="onoff' + (b.active ? ' on' : '') + '" role="switch" aria-checked="' + b.active + '" data-toggle="' + b.id + '"><i></i>' + (b.active ? 'Enabled' : 'Disabled') + '</button><span class="moves">' +
      '<button type="button" class="mv" data-move="' + b.id + '" data-swap="' + (at > 0 ? list[at - 1].id : '') + '"' + (at > 0 ? '' : ' disabled') + ' aria-label="Move ' + esc(b.name) + ' up" title="Move up">▲</button>' +
      '<button type="button" class="mv" data-move="' + b.id + '" data-swap="' + (at < list.length - 1 ? list[at + 1].id : '') + '"' + (at < list.length - 1 ? '' : ' disabled') + ' aria-label="Move ' + esc(b.name) + ' down" title="Move down">▼</button></span></div>';
    return '<section class="lane' + (b.active ? '' : ' inactive') + '"><div class="lg"><div class="cellwrap"><div class="cap"></div><button type="button" class="cell" data-open="premium" data-b="' + b.id + '"><span class="fill" style="height:' + level + '%"></span><span class="cin"><b>' + esc(b.name) + '</b>' + (b.premium == null ? '<span>not available</span>' : '<span class="big">' + num(b.premium) + '</span><span>packs</span>') + '</span></button>' +
      '<div class="btools"><button type="button" class="ib" data-open="rename" data-b="' + b.id + '" aria-label="Rename ' + esc(b.name) + '" title="Rename">✎</button><button type="button" class="ib' + (b.info ? ' has' : '') + '" data-open="info" data-b="' + b.id + '" aria-label="Info about ' + esc(b.name) + '" title="Info">ⓘ</button></div>' + linkSelect(b) + '<div class="under">Target ' + num(b.target) + ' · premium ' + num(b.premium_percent) + '%</div>' + bar + '</div>' +
      '<div class="plist">' + 
      (b.parts.length ? '<div class="ph"><span>' + (cat ? b.parts.filter(function (p) { return categoryOf(p).name === cat; }).length + ' of ' : '') + b.parts.length + ' parts</span><span>Per battery</span><span>MOQ <button type="button" class="fx" data-open="formula" aria-label="How these numbers are worked out" title="How these numbers are worked out">ⓘ</button></span><span>Cost</span><span>Selling</span><span></span><span>Track</span></div>' + grouped(b) : '<div class="empty">No parts yet. Tell Claude: <i>"Add 112 cells per battery to ' + esc(b.name) + '"</i>.</div>') + '</div>' +
      '<div class="result"><button type="button" class="rbtn premium" data-open="premium" data-b="' + b.id + '">★ Premium first<b>' + count(b.premium) + '</b><span>' + countNote(b.premium, b.premium_missing) + '</span></button>' +
      '<button type="button" class="rbtn" data-open="standard" data-b="' + b.id + '">Standard<b>' + count(b.standard) + '</b><span>' + countNote(b.standard, b.standard_missing) + '</span></button>' +
      '<button type="button" class="rbtn order" data-open="order" data-b="' + b.id + '">What to order<span>' + (b.target ? 'for ' + num(b.target) + ' packs · ' + (short ? short + ' part' + (short > 1 ? 's' : '') + ' short' : 'in stock') : 'choose a pack count') + '</span></button></div></div></section>';
  }

  function shownByState() { return data.batteries.filter(function (b) { return filter === 'all' || b.active === (filter === 'active'); }); }
  function visible() {
    return shownByState().filter(function (b) { return (!pick || String(b.id) === pick) && (!cat || b.parts.some(function (p) { return categoryOf(p).name === cat; })); });
  }
  // drop-downs for one battery and one category; a choice that no longer exists falls back to all
  function picks() {
    var batteries = shownByState(), cats = {};
    batteries.forEach(function (b) { b.parts.forEach(function (p) { var c = categoryOf(p); cats[c.name] = c.rank; }); });
    if (pick && !batteries.some(function (b) { return String(b.id) === pick; })) pick = '';
    if (cat && cats[cat] === undefined) cat = '';
    var opt = function (value, label, chosen) { return '<option value="' + esc(value) + '"' + (value === chosen ? ' selected' : '') + '>' + esc(label) + '</option>'; };
    return '<select class="pick" id="pbattery" aria-label="Battery">' + opt('', 'All batteries', pick) + batteries.map(function (b) { return opt(String(b.id), b.name, pick); }).join('') + '</select>' +
      '<select class="pick" id="pcategory" aria-label="Category">' + opt('', 'All categories', cat) + Object.keys(cats).sort(function (a, c) { return cats[a] - cats[c]; }).map(function (n) { return opt(n, n, cat); }).join('') + '</select>';
  }
  function seg() {
    return '<div class="seg" role="group" aria-label="Show batteries">' + [['active', 'Enabled'], ['inactive', 'Disabled'], ['all', 'All']].map(function (f) {
      var n = data.batteries.filter(function (b) { return f[0] === 'all' || b.active === (f[0] === 'active'); }).length;
      return '<button type="button" class="segb' + (filter === f[0] ? ' on' : '') + '" aria-pressed="' + (filter === f[0]) + '" data-filter="' + f[0] + '">' + f[1] + ' ' + n + '</button>';
    }).join('') + '</div>';
  }

  function draw() {
    var b = data.batteries.filter(function (x) { return x.active; }), drops = data.batteries.length ? picks() : '', list = visible();
    var head = '<div class="card phead"><div class="between"><h2>Battery Planner</h2><div class="ptools">' + (data.batteries.length ? drops + seg() : '') + '<button class="btn sm" id="prefresh" type="button">&#8635; Refresh from Zoho</button></div></div><div id="pbox"></div></div>';
    var left = data.batteries.length ? (list.length ? list.map(lane).join('') : '<div class="card empty">No batteries match.</div>') + (b.length > 1 ? '<div><button class="btn ghost" type="button" data-open="all">One order list for all batteries</button></div>' : '')
      : '<div class="card start"><div class="cap"></div><div class="blank"></div><h3>No batteries yet</h3><p class="muted">Add one through Claude, for example:</p><p class="say">Create a battery 32700 48V 40Ah, target 100 packs, 60% premium, with 112 cells per battery.</p></div>';
    var trade = '<aside class="trade"><h3>Available for trading</h3><p class="muted">Extra stock, not needed for your battery targets and at least one minimum sale quantity. Value at selling price.</p>' +
      (data.trading.length ? data.trading.map(function (r) { return '<button type="button" class="trow" data-open="item" data-item="' + r.item_id + '"><span><b>' + esc(r.name) + '</b><small>' + esc(r.sku) + '</small></span><span class="sq"><b>' + num(r.qty) + ' ' + esc(r.unit) + '</b><small>' + money(Math.round(r.value)) + '</small></span></button>'; }).join('') : '<p class="muted">Nothing spare.</p>') + '</aside>';
    h.view.innerHTML = head + (data.batteries.length ? '<div class="pgrid"><div class="left">' + left + '</div>' + trade + '</div>' : left) + '<dialog id="pop"></dialog>';
    $('prefresh').addEventListener('click', function () { $('prefresh').disabled = true; h.api('POST', '/api/planner/refresh', {}).then(watch).catch(function (e) { $('prefresh').disabled = false; h.fail(e); }); });
    [['pbattery', function (v) { pick = v; }], ['pcategory', function (v) { cat = v; }]].forEach(function (d) {
      if ($(d[0])) $(d[0]).addEventListener('change', function (e) { d[1](e.target.value); draw(); });
    });
    [].forEach.call(h.view.querySelectorAll('[data-link]'), function (s) {
      s.addEventListener('change', function () { saveBattery(s.dataset.link, { collection: s.value }, function () { h.toast(s.value ? 'Linked' : 'Marked orphan'); }); });
    });
    status(data.refresh);
  }

  function status(x) {
    var box = $('pbox'), btn = $('prefresh'); if (!box || !btn) return;
    btn.disabled = !!x.running;
    if (x.running) { box.innerHTML = '<div class="small"><b>' + x.percent + '%</b> ' + esc(x.step) + '</div><div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + x.percent + '"><b style="width:' + x.percent + '%"></b></div>'; watch(x); return; }
    var l = x.last;
    // only problems are written out; when it was last refreshed shows on hovering the button
    btn.title = l ? 'Last refreshed ' + h.when(l.at) : '';
    box.innerHTML = !l ? '<div class="banner">Nothing has been read from Zoho yet. Press Refresh from Zoho.</div>'
      : (l.error ? '<div class="banner">Last refresh stopped: ' + esc(l.error) + '</div>' : '') + (l.bills_error ? '<div class="banner">Purchase history is not available. ' + esc(l.bills_error) + '</div>' : '');
  }
  function watch(x) {
    clearTimeout(timer);
    if (x && x.running === false && x.percent === 100) { h.toast('100% - refreshed from Zoho'); return load(); }
    var box = $('pbox'); if (box && x) { $('prefresh').disabled = true; box.innerHTML = '<div class="small"><b>' + x.percent + '%</b> ' + esc(x.step) + '</div><div class="bar"><b style="width:' + x.percent + '%"></b></div>'; }
    timer = setTimeout(function () {
      if (!$('pbox')) return; // the user moved to another screen
      h.api('GET', '/api/planner/refresh').then(function (y) { if (y.running) watch(y); else { if (y.last && y.last.error) h.toast('Refresh stopped'); else h.toast('100% - refreshed from Zoho'); load(); } }).catch(h.fail);
    }, 900);
  }

  // ---------- pop-ups ----------
  function show(title, body) {
    var d = $('pop'); d.innerHTML = '<div class="between"><h3>' + esc(title) + '</h3><button type="button" class="btn ghost sm" data-close="1">Close</button></div>' + body;
    if (!d.open) d.showModal();
  }
  function orderHtml(r) {
    var choice = function (x, c) {
      if (!c) return '<span class="muted">No second supplier</span>';
      return '<b>' + esc(c.purchaser) + '</b> · ' + money(c.price) + ' ' + vs(c.vs_benchmark) + '<div>Order ' + num(c.qty) + ' ' + esc(x.unit) + ' = <b>' + money(c.cost) + '</b></div><div class="muted">' + [c.phone, c.days != null ? c.days + ' days' : '', c.buy_moq ? 'min ' + num(c.buy_moq) : ''].filter(Boolean).map(esc).join(' · ') + '</div>';
    };
    var who = {};
    r.order.forEach(function (x) { if (x.first) (who[x.first.purchaser] = who[x.first.purchaser] || []).push(x); });
    return (r.order.length ? '<h4>What to order</h4>' + table(['Item', '1st choice: cheapest', '2nd choice: next cheapest'], r.order.map(function (x) {
      return ['<b>' + esc(x.name) + '</b><div class="muted">' + esc(x.sku) + ' · need ' + num(x.need) + ', have ' + num(x.stock) + '</div><div class="no">Short ' + num(x.short) + ' ' + esc(x.unit) + '</div>',
        x.first ? choice(x, x.first) + (x.second_cheaper_by ? '<div class="up">2nd costs ' + money(x.second_cheaper_by) + ' less for this quantity</div>' : '') : '<span class="no">No supplier with a price yet</span>', x.first ? choice(x, x.second) : ''];
    })) + '<p><b>Total with 1st choices: ' + money(r.total) + '</b></p>' + (Object.keys(who).length ? '<h4>Who to call</h4>' + table(['Supplier', 'Items to order', 'Amount'], Object.keys(who).map(function (name) {
      var list = who[name];
      return ['<b>' + esc(name) + '</b><div class="muted">' + esc(list[0].first.phone) + '</div>', list.map(function (x) { return '<div>' + esc(x.name) + ': ' + num(x.first.qty) + ' ' + esc(x.unit) + '</div>'; }).join(''), money(list.reduce(function (t, x) { return t + x.first.cost; }, 0))];
    })) : '') : '<p class="ok">Stock covers this. Nothing to order.</p>') +
      (r.enough.length ? '<p class="muted">✓ Enough in stock: ' + r.enough.map(esc).join(', ') + '</p>' : '') +
      (r.not_planned.length ? '<p>' + orphan('not planned') + ' ' + r.not_planned.map(function (x) { return esc(x.name) + ' (' + num(x.need) + ' ' + esc(x.unit) + ' needed)'; }).join(', ') + '</p>' : '');
  }
  function orderPop(b, packs, premium) {
    var url = '/api/planner/order' + (b ? '?battery=' + encodeURIComponent(b.name) + '&packs=' + packs + '&premium=' + premium : '');
    h.api('GET', url).then(function (r) {
      show(b ? 'Order plan: ' + b.name : 'One order list for all batteries', (b ? '<form id="of" class="row"><label>How many battery packs?<input name="n" type="number" min="1" value="' + packs + '"></label><label>How many of them premium? (%)<input name="p" type="number" min="0" max="100" value="' + premium + '"></label><button class="btn fit" type="submit">Show plan</button></form>' : '') +
        orderHtml(r) + '<p class="muted">Needed includes a 10% buffer on parts with options. Spare premium stock counts against general need.' + (b ? '' : ' Each battery is planned at its own target.') + '</p>');
      if (b) $('of').addEventListener('submit', function (e) { e.preventDefault(); orderPop(b, Math.max(0, Number(e.target.n.value) || 0), Math.max(0, Number(e.target.p.value) || 0)); });
    }).catch(h.fail);
  }
  function itemPop(i) {
    var use = [];
    data.batteries.forEach(function (b) { b.parts.forEach(function (p) { p.options.forEach(function (o) { if (o.general === i.id || o.premium === i.id) use.push([esc(b.name), esc(p.name + (o.material ? ' · ' + o.material : '')), num(p.qty) + ' ' + esc(p.unit), num(o.share) + '%']); }); }); });
    show(i.name, '<h4>From Zoho</h4>' + table(['Detail', 'Value'], [['SKU', esc(i.sku || '–')], ['HSN code', esc(i.hsn || '–')], ['GST', i.gst == null ? '–' : num(i.gst) + '%'], ['Unit', esc(i.unit)], ['Buying price', i.cost ? money(i.cost) + (i.cost_from_bill ? ' (last bill)' : '') : '–'], ['Selling price', money(i.rate)], ['Stock on hand', num(i.stock) + ' ' + esc(i.unit)], ['MOQ', i.sale_moq ? num(i.sale_moq) + ' ' + esc(i.unit) : '–']]) + '<p>' + zlink(i) + '</p>' +
      '<h4>Suppliers</h4>' + supplierTable(i) + '<h4>Used in</h4>' + table(['Battery', 'Part', 'Per battery', 'Share'], use));
  }
  // every supplier of an item, compared on the price of one piece with the benchmark, or with the cheapest while it has no price
  function supplierTable(i) {
    if (!i.buyers.length) return '<p class="muted">No supplier yet. Tell Claude who sells it and at what price.</p>';
    var priced = i.buyers.filter(function (b) { return b.price > 0; });
    var ref = i.buyers.filter(function (b) { return b.benchmark && b.price > 0; })[0];
    var base = ref ? ref.price : Math.min.apply(null, priced.map(function (b) { return b.price; }));
    var diff = function (b) {
      if (!(b.price > 0)) return '–';
      var v = (b.price - base) / base * 100;
      if (Math.abs(v) < 0.005) return ref ? (b.benchmark ? 'Benchmark' : 'same') : 'Cheapest';
      return v < 0 ? '<span class="down">▼ ' + num(-v) + '%</span>' : '<span class="up">▲ ' + num(v) + '%</span>';
    };
    return table(['Supplier', 'Unit', 'Rate', 'MOQ', 'Price / ' + esc(unitName(i.unit)), ref ? '% vs ' + esc(ref.name.split(' ')[0]) : '% vs cheapest'], i.buyers.map(function (b) {
      var per = b.per || 1, unit = b.unit || i.unit;
      return { cls: b.benchmark ? 'arbrow' : '', cells: ['<b>' + esc(b.name) + '</b>' + (b.benchmark ? ' <span class="bm">Benchmark</span>' : ''), b.price > 0 ? esc(unit) + (per > 1 ? ' of ' + num(per) : '') : '–', b.price > 0 ? money(b.price * per) : 'to find out', b.buy_moq ? num(b.buy_moq) + ' ' + esc(i.unit) : '–', b.price > 0 ? money(b.price) : '–', diff(b)] };
    }));
  }
  var unitName = function (u) { return /^(pcs|nos|pc|no)$/i.test(u) ? 'piece' : u; };
  function formulaPop() {
    show('How these numbers are worked out', table(['Number', 'Formula'], [
      ['Per battery', 'Quantity of the part in one battery pack'],
      ['MOQ', 'The smallest minimum order quantity among the items linked to this part. Items with none in Zoho are left out.'],
      ['Cost / Buying', 'Purchase price in Zoho. Where Zoho has none, the price on the last bill.'],
      ['Selling', 'Selling price in Zoho. A range where the options differ.'],
      ['Needed', 'Per battery × target packs'],
      ['OK / Short', 'Short when, for any option, stock (general + premium) is less than per battery × target packs × that option\u2019s share'],
      ['Battery packs', 'For each tracked item: stock ÷ (per battery × share), rounded down. The smallest of these is the pack count.'],
      ['Price / piece', 'Supplier rate ÷ pieces in the supplier\u2019s unit'],
      ['% vs benchmark', '(supplier price per piece − benchmark price per piece) ÷ benchmark price per piece × 100'],
    ].map(function (r) { return ['<b>' + r[0] + '</b>', r[1]]; })));
  }
  function buyerPop(i, who) {
    var b = i.buyers.filter(function (x) { return x.name === who; })[0]; if (!b) return;
    var rows = b.history.map(function (x, n) { return [day(x.date), esc(x.bill || ''), num(x.qty) + ' ' + esc(i.unit), money(x.price), n ? change(x.price, b.history[n - 1].price) : '–']; }).reverse();
    show(b.name + ' · ' + (i.sku || i.name), '<p>' + zlink(i) + ' ' + (b.in_zoho ? '<span class="pill ok">Supplier in Zoho</span>' : orphan('supplier not in Zoho')) + ' ' + vs(b.vs_benchmark) + '</p><p class="muted">' + [b.phone, b.buy_moq ? 'buying MOQ ' + num(b.buy_moq) : '', b.days != null ? b.days + ' days to deliver' : '', b.quoted != null ? 'quoted ' + money(b.quoted) : ''].filter(Boolean).map(esc).join(' · ') + '</p>' +
      (b.history.length ? '<p><b>Last price ' + money(b.price) + '</b> per ' + esc(i.unit) + ' · bought ' + num(b.history.reduce(function (t, x) { return t + x.qty; }, 0)) + ' in all, worth ' + money(b.history.reduce(function (t, x) { return t + x.qty * x.price; }, 0)) + '</p>' + table(['Bought on', 'Bill', 'Quantity', 'Price per unit', 'Change'], rows)
        : '<p class="muted">No bill for this item from them in Zoho. The price shown is their quote.</p>'));
  }
  function packPop(b, premium) {
    var n = premium ? b.premium : b.standard, missing = premium ? b.premium_missing : b.standard_missing;
    if (n == null) return show(premium ? '★ Premium first' : 'Standard pack', '<p>No pack count: every tracked part must be available.</p>' + (missing.length ? table(['Not available'], missing.map(function (x) { return [esc(x)]; })) : '<p class="muted">No part is tracked.</p>') + '<p class="muted">Link or stock these parts, or switch their tracking off.</p>');
    var limit = premium ? b.premium_limit : b.standard_limit, rows = [];
    b.parts.filter(function (p) { return p.tracked; }).forEach(function (p) { p.options.forEach(function (o) {
      var g = item(o.general), pr = item(o.premium), per = p.qty * o.share / 100;
      if (!(per > 0) || (!g && !pr)) return;
      var name = p.name + (o.material ? ' · ' + o.material : ''), have = (g ? g.stock : 0) + (premium && pr ? pr.stock : 0), fit = Math.floor(Math.max(0, have) / per + 1e-9);
      var use = b.draw_list.filter(function (d) { return d.name === name; })[0];
      var from = (premium && pr ? pr : g || pr).buyers.filter(function (x) { return x.price > 0; }).slice().sort(function (a, c) { return a.price - c.price; }).slice(0, 2).map(function (x) { return '<div>' + esc(x.name) + ' · ' + money(x.price) + '</div>'; }).join('') || '–';
      var cells = [esc(name)];
      if (premium) cells.push(pr ? num(pr.stock) + ' ' + esc(p.unit) : '<span class="muted">no premium version</span>');
      cells.push(g ? num(g.stock) + ' ' + esc(p.unit) : orphan(), '<b' + (fit === n ? ' class="no"' : '') + '>' + num(fit) + ' packs</b>');
      cells.push(premium ? (use && use.premium ? '<div class="gt">★ ' + num(use.premium) + ' premium</div>' : '') + (use && use.general ? '<div>' + num(use.general) + ' general</div>' : '') : num(Math.max(0, have - per * n)) + ' ' + esc(p.unit), from);
      rows.push({ cells: cells, fit: fit });
    }); });
    rows.sort(function (a, c) { return a.fit - c.fit; });
    show((premium ? '★ Premium first: ' : 'Standard pack: ') + num(n) + ' packs', '<p>' + (premium ? 'Premium is used first and general fills the gaps.' : 'General parts only.') + (limit ? ' Limited by <b>' + esc(limit) + '</b>.' : '') + '</p>' +
      (b.orphans.length ? '<p>' + orphan('not counted') + ' ' + b.orphans.map(esc).join(', ') + '</p>' : '') +
      (rows.length ? table(premium ? ['Item', 'Premium stock', 'General stock', 'Enough for', 'Used for ' + num(n) + ' packs', 'Cheapest from'] : ['Item', 'General stock', 'Enough for', 'Left after ' + num(n), 'Cheapest from'], rows) : '<p class="muted">No part is linked to a Zoho item yet, so nothing can be counted.</p>'));
  }

  document.addEventListener('toggle', function (e) { var k = e.target.dataset && e.target.dataset.key; if (k) opened[k] = e.target.open; }, true);
  document.addEventListener('click', function (e) {
    if (!data || !$('pop') || e.target.closest('a')) return;
    if (e.target.closest('[data-close]') || e.target === $('pop')) return $('pop').close();
    var f = e.target.closest('[data-filter]');
    if (f) { filter = f.dataset.filter; return draw(); }
    var k2 = e.target.closest('[data-track]');
    if (k2) {
      e.preventDefault(); // the switch sits in the row's heading, which must not open
      k2.disabled = true;
      return h.api('POST', '/api/planner/part/' + k2.dataset.track, { tracked: k2.getAttribute('aria-checked') !== 'true' }).then(load).catch(h.fail);
    }
    var t = e.target.closest('[data-toggle], [data-move]');
    if (t) {
      var id = t.dataset.toggle || t.dataset.move, on = t.dataset.toggle ? !data.batteries.filter(function (x) { return String(x.id) === id; })[0].active : null;
      t.disabled = true;
      return h.api('POST', '/api/planner/battery/' + id, t.dataset.toggle ? { active: on } : { swap: Number(t.dataset.swap) }).then(load).then(function () { if (on !== null) h.toast(on ? 'Enabled' : 'Disabled'); }).catch(h.fail);
    }
    var o = e.target.closest('[data-open]'); if (!o) return;
    if (o.dataset.open === 'formula') return formulaPop();
    var b = data.batteries.filter(function (x) { return String(x.id) === o.dataset.b; })[0], i = data.items[o.dataset.item];
    var k = o.dataset.open;
    if (k === 'item' && i) itemPop(i);
    else if (k === 'buyer' && i) buyerPop(i, o.dataset.who);
    else if ((k === 'premium' || k === 'standard') && b) packPop(b, k === 'premium');
    else if (k === 'order' && b) orderPop(b, b.target || Math.max(1, b.premium || 0), b.premium_percent);
    else if (k === 'all') orderPop(null);
    else if (k === 'info' && b) infoPop(b);
    else if (k === 'rename' && b) renamePop(b);
  });

  function load() {
    var still = h.still();
    return h.api('GET', '/api/planner').then(function (r) { if (!still()) return; data = r; draw(); });
  }
  window.plannerScreen = function (helpers) { h = helpers; clearTimeout(timer); return load(); };
})();

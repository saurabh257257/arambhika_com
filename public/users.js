// The administrator's list of users and each one's dashboard. Read only; the server decides who may see it.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n) => "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–");
  const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "–");
  const STATUS = { confirmed: "Paid", awaiting_payment: "Awaiting payment", failed: "Failed" };
  let users = [];

  const get = async (url) => {
    const res = await fetch(url);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(body.error || "Something went wrong"), { status: res.status });
    return body;
  };

  function shown() {
    const q = $("q").value.trim().toLowerCase(), show = $("show").value, days = Number($("since").value), state = $("state").value, sort = $("sort").value;
    const list = users.filter((u) =>
      (!q || [u.mobile, u.name, u.company, u.city, u.email].join(" ").toLowerCase().includes(q)) &&
      (!show || (show === "incomplete" ? !u.complete : u[show] > 0)) &&
      (!days || (u.lastSeen && Date.now() - Date.parse(u.lastSeen) <= days * 86400000)) &&
      (!state || u.state === state));
    const by = { seen: (a, b) => String(b.lastSeen || "").localeCompare(String(a.lastSeen || "")), spent: (a, b) => b.spent - a.spent, cart: (a, b) => b.cart - a.cart, name: (a, b) => (a.name || "~").localeCompare(b.name || "~") };
    return list.sort(by[sort]);
  }

  function draw() {
    const list = shown();
    $("count").textContent = `${list.length} of ${users.length} users`;
    $("list").innerHTML = list.length
      ? `<table><thead><tr><th>User</th><th>Mobile</th><th class="hide">Place</th><th class="n">Orders</th><th class="n hide">Order value</th><th class="n">Cart</th><th class="n hide">Saved</th><th>Last seen</th></tr></thead><tbody>` +
        list.map((u) => `<tr data-mobile="${esc(u.mobile)}"><td><button type="button" class="open">${esc(u.name || "No name yet")}</button>${u.company ? `<small>${esc(u.company)}</small>` : ""}${u.complete ? "" : `<span class="pill">Profile not complete</span>`}</td><td>${esc(u.mobile)}</td><td class="hide">${esc([u.city, u.state].filter(Boolean).join(", ") || "–")}</td><td class="n">${u.orders}${u.pending ? `<small>${u.pending} unpaid</small>` : ""}</td><td class="n hide">${money(u.spent)}</td><td class="n">${u.cart}</td><td class="n hide">${u.saved}</td><td>${esc(day(u.lastSeen))}</td></tr>`).join("") +
        "</tbody></table>"
      : `<p class="empty">No users match.</p>`;
  }

  const rows = (list, head, line) => (list.length ? `<div class="wrap"><table><thead><tr>${head}</tr></thead><tbody>${list.map(line).join("")}</tbody></table></div>` : `<p class="none">Nothing here.</p>`);

  async function open(mobile) {
    const u = await get(`/api/admin/users/${mobile}`);
    const p = u.profile, name = [p.firstName, p.lastName].filter(Boolean).join(" ");
    const paid = u.orders.filter((o) => o.status === "confirmed"), waiting = u.orders.filter((o) => o.status === "awaiting_payment");
    const details = [["Mobile", u.mobile], ["Email", p.email], ["Address", [p.address, p.city, p.state, p.postalCode].filter(Boolean).join(", ")], ["GST number", p.gstin], ["Business", p.gstTradeName || p.gstLegalName],
      ["Last seen", when(u.lastSeen)], ["First seen", u.visits ? when(u.visits.firstAt) : ""], ["Logins", u.visits ? String(u.visits.logins) : ""]];
    $("pop").innerHTML = `<div class="top"><h2>${esc(name || u.mobile)}</h2><button type="button" class="close" data-close>Close</button></div>` +
      `<div class="stats"><div class="stat"><small>Paid orders</small><b>${paid.length}</b></div><div class="stat"><small>Awaiting payment</small><b>${waiting.length}</b></div><div class="stat"><small>Items in cart</small><b>${u.cart.length}</b></div><div class="stat"><small>Saved products</small><b>${u.saved.length}</b></div></div>` +
      `<dl>${details.filter((d) => d[1]).map((d) => `<dt>${d[0]}</dt><dd>${esc(d[1])}</dd>`).join("")}</dl>` +
      `<h3>Orders</h3>` + rows(u.orders, `<th>Date</th><th>Order</th><th>Items</th><th>Status</th><th class="n">Total</th>`, (o) => `<tr><td>${esc(day(o.placedAt))}</td><td>${esc(o.number || "–")}</td><td>${o.items.map((i) => esc(`${i.label} × ${i.qty}`)).join("<br>") || "–"}</td><td>${esc(STATUS[o.status] || o.status)}</td><td class="n">${money(o.total)}</td></tr>`) +
      `<h3>Cart</h3>` + rows(u.cart, `<th>Product</th><th class="n">Quantity</th>`, (i) => `<tr><td>${esc(i.name)}</td><td class="n">${esc(i.qty)} ${esc(i.unit)}</td></tr>`) +
      `<h3>Saved products</h3>` + rows(u.saved, `<th>Product</th>`, (s) => `<tr><td>${esc(s)}</td></tr>`);
    if (!$("pop").open) $("pop").showModal();
  }

  $("list").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-mobile]"); if (tr) open(tr.dataset.mobile).catch((err) => alert(err.message)); });
  $("pop").addEventListener("click", (e) => { if (e.target === $("pop") || e.target.closest("[data-close]")) $("pop").close(); });
  ["q", "show", "since", "state", "sort"].forEach((id) => $(id).addEventListener(id === "q" ? "input" : "change", draw));

  get("/api/admin/users").then((data) => {
    users = data.users;
    $("state").insertAdjacentHTML("beforeend", [...new Set(users.map((u) => u.state).filter(Boolean))].sort().map((s) => `<option>${esc(s)}</option>`).join(""));
    $("message").hidden = true; $("tools").hidden = false; $("list").hidden = false;
    draw();
  }).catch((err) => {
    $("message").innerHTML = err.status === 401 ? `Please <a href="/account.html">log in</a> with the administrator's mobile number.` : esc(err.message);
  });
})();

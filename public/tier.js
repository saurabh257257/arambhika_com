// Premium or general use. The rule: an SKU that starts with "P" is premium, everything else is general use.
// The same file serves the browser (shop, category and product pages) and the server, so the rule lives in one place.
(() => {
  const isPremium = (sku) => /^p/i.test(String(sku || "").trim());
  // PABC1 (premium) and GABC1 or ABC1 (general use) are the same product in two grades
  const familyOf = (sku) => String(sku || "").trim().toLowerCase().replace(/^[pg]/, "");

  // Keeps the two grades of a product side by side, premium first, and premium products ahead of the rest.
  // `rank` (availability, 0 is best) still comes before grade, so a sold-out premium item does not lead the row.
  const order = (items, skuOf, rankOf = () => 0) => {
    const groups = new Map();
    items.forEach((item, i) => {
      const key = familyOf(skuOf(item)) || `#${i}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    });
    return [...groups.values()]
      .map((list, i) => ({
        i,
        rank: Math.min(...list.map(rankOf)),
        grade: list.some((x) => isPremium(skuOf(x))) ? 0 : 1,
        list: [...list].sort((a, b) => Number(isPremium(skuOf(b))) - Number(isPremium(skuOf(a)))),
      }))
      .sort((a, b) => a.rank - b.rank || a.grade - b.grade || a.i - b.i)
      .flatMap((g) => g.list);
  };

  // Which cards make up the one row a category shows: half premium and half general use when it has both,
  // so the two can be compared side by side; a grade with too few items leaves its places to the other.
  const firstRow = (items, cols, premiumOf) => {
    const premium = items.filter(premiumOf);
    const general = items.filter((x) => !premiumOf(x));
    const take = Math.min(premium.length, Math.max(Math.ceil(cols / 2), cols - general.length));
    return [...premium.slice(0, take), ...general.slice(0, cols - take)];
  }

  const badge = (premium) =>
    premium ? '<span class="tier-badge">&#9733; Premium</span>' : '<span class="tier-tag">General use</span>';

  const CHOICES = [["all", "All"], ["premium", "&#9733; Premium"], ["general", "General use"]];
  const readTier = (search) => {
    const t = new URLSearchParams(search || "").get("tier");
    return t === "premium" || t === "general" ? t : "all";
  };
  const matches = (choice, tier) => choice === "all" || choice === tier;

  // the All / Premium / General use switch; onChange gets the choice, which is also kept in the address
  const mountSwitch = (host, active, onChange) => {
    const paint = (choice) => {
      host.innerHTML = `<span class="tier-label">Show:</span>${CHOICES.map(([value, label]) =>
        `<button type="button" class="tier-btn tier-btn-${value}${value === choice ? " active" : ""}" data-tier="${value}" aria-pressed="${value === choice}">${label}</button>`).join("")}`;
    };
    paint(active);
    host.addEventListener("click", (event) => {
      const btn = event.target.closest(".tier-btn");
      if (!btn) return;
      const choice = btn.dataset.tier;
      paint(choice);
      const url = new URL(window.location.href);
      if (choice === "all") url.searchParams.delete("tier");
      else url.searchParams.set("tier", choice);
      window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
      onChange(choice);
    });
    return { set: paint };
  };

  globalThis.ArambhikaTier = { isPremium, familyOf, order, firstRow, badge, readTier, matches, mountSwitch };

  // category pages arrive already written by the server; here they only need the switch
  if (typeof document === "undefined") return;
  const grid = document.querySelector(".cp-grid");
  const host = document.querySelector("#tierSwitch");
  if (!grid || !host) return;
  const cards = [...grid.querySelectorAll(".prod-card")];
  const apply = (choice) => cards.forEach((c) => { c.hidden = !matches(choice, c.dataset.tier); });
  const start = readTier(window.location.search);
  mountSwitch(host, start, apply);
  apply(start);
})();

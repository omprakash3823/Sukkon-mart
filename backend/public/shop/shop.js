// Looking around and buying: start page, categories, search, product, cart and payment.
import { ApiError, api, at, button, choices, day, dialog, div, field, form, h, icon, link, muted, newKey, openLater, panel, rs, session, slotText, store, toast, tr, when } from "./lib.js";
import { go, needLogin, refresh } from "./app.js";
import { phoneDialog } from "./account.js";

const img = (src, className = "pic", alt = "") => h("img", { src: src ?? "/logo.png", alt, className: src ? className : `${className} none`, loading: "lazy" });
const label = (p) => [p.color, p.unit].filter(Boolean).join(", ");
const canBuy = (p) => p.stock > 0 && (p.vendorOpen || p.vendorTakesLater) && p.here !== false;
const price = (p) => div("price", h("b", {}, rs(p.price)), p.mrp > p.price && h("s", { "aria-label": `MRP ${rs(p.mrp)}` }, rs(p.mrp)));
const off = (p) => (p.mrp > p.price ? Math.floor(((p.mrp - p.price) * 100) / p.mrp) : 0);

/** ADD, or − 2 +. Follows the cart by itself. */
function qty(p, onchange) {
  const el = div("qty"), max = canBuy(p) ? Math.min(p.stock, p.maxPerCustomer ?? 50) : 0;
  const draw = () => {
    const n = store.qty(p.id), set = (v) => { store.setQty(p, v); draw(); onchange?.(); };
    el.replaceChildren(...(n ? [h("button", { type: "button", "aria-label": `Remove one ${p.name}`, onclick: () => set(n - 1) }, "−"), h("b", { "aria-live": "polite" }, n), h("button", { type: "button", "aria-label": `Add one more ${p.name}`, disabled: n >= max, onclick: () => set(n + 1) }, "+")]
      : [h("button", { type: "button", className: "add", disabled: !max, "aria-label": max ? `ADD ${p.name}` : null, onclick: () => set(1) }, max ? "ADD" : "Sold out")]));
    el.classList.toggle("on", n > 0);
  };
  draw();
  return el;
}
function heart(p) {
  const on = () => store.marks.wished.includes(p.id);
  const b = button(icon("heart"), async () => { needLogin(); store.marks = on() ? await api.del(`/wishlist/${p.id}`) : await api.put(`/wishlist/${p.id}`); draw(); }, "heart");
  const draw = () => { b.setAttribute("aria-label", tr(on() ? "Remove from wish list" : "Add to wish list")); b.setAttribute("aria-pressed", on()); };
  draw();
  return b;
}
export const card = (p) => h("article", { className: "card" },
  h("a", { href: `#/product/${p.id}` }, img(p.imageUrl), off(p) > 0 && h("span", { className: "off" }, `${off(p)}% OFF`), h("b", { className: "name" }, p.name), h("small", {}, label(p)), h("small", { className: "from" }, p.vendorOpen ? p.vendorName : `${p.vendorName} (closed)`)),
  heart(p), price(p), p.options > 1 && canBuy(p) && !store.qty(p.id) ? h("a", { className: "btn options", href: `#/product/${p.id}` }, `${p.options} options`) : qty(p));
const row = (products) => div("row", products.map(card));
const heading = (text, href) => div("heading", h("h2", {}, text), href && link(href, "See all"));

export async function homePage() {
  const d = await api.get(`/home?${at()}`);
  const to = (b) => ({ category: `#/category/${b.linkValue}`, product: `#/product/${b.linkValue}`, search: `#/search?q=${encodeURIComponent(b.linkValue)}` })[b.linkType];
  return div("home",
    h("a", { className: "searchbox", href: "#/search" }, icon("search"), "Search for milk, bread, soap…"),
    d.area && h("p", { className: "eta" }, `Delivery in ${d.area.etaMinutes} minutes`),
    !d.sections.length ? panel(h("h2", {}, "No stores here yet"), h("p", {}, "We are adding shops in your area. Try another location."), h("a", { className: "btn primary", href: "#/location" }, "Change location")) : [
      d.banners.length > 0 && div("row banners", d.banners.map((b) => { const pic = h("img", { src: b.imageUrl, alt: b.title }); return to(b) ? h("a", { href: to(b) }, pic) : pic; })),
      heading("Shop by category"), div("cats", d.categories.map((c) => h("a", { href: `#/category/${c.id}` }, img(c.imageUrl), h("span", {}, c.name)))),
      d.deals.length > 0 && div("deals", heading("Best deals today"), row(d.deals)),
      d.sections.map((s) => [heading(s.category.name, `#/category/${s.category.id}`), row(s.products)])]);
}

/** A list that grows, with its own sorting and filters. */
function results(base) {
  const grid = div("grid"), foot = div("center"), f = { sort: "relevance", brand: "", inStock: false };
  let page = 1, turn = 0;
  const brands = h("select", { "aria-label": "Brand", hidden: true, onchange: (e) => { f.brand = e.target.value; load(1); } });
  const load = async (n) => {
    const mine = ++turn;
    if (n === 1) grid.replaceChildren(muted("Loading…"));
    foot.replaceChildren();
    try {
      const r = await api.get(`/products?${at({ ...base(), ...f, page: n })}`);
      if (mine !== turn) return; // another filter was chosen meanwhile
      page = n;
      if (n === 1) { grid.replaceChildren(); if (!f.brand && r.brands) { brands.replaceChildren(h("option", { value: "" }, "All brands"), ...r.brands.map((b) => h("option", { value: b }, b))); brands.hidden = r.brands.length < 2; } }
      grid.append(...r.items.map(card));
      if (!grid.children.length) grid.append(muted("Nothing found"));
      if (r.hasMore) foot.append(button("Show more", () => load(page + 1)));
    } catch (e) { if (mine === turn) { if (n === 1) grid.replaceChildren(); foot.replaceChildren(h("p", { className: "error" }, e.message), button("Try again", () => load(n))); } }
  };
  const sort = h("select", { "aria-label": "Sort by", onchange: (e) => { f.sort = e.target.value; load(1); } }, [["relevance", "Best match"], ["price_low", "Price: low to high"], ["price_high", "Price: high to low"], ["discount", "Biggest discount"], ["rating", "Best rated"], ["newest", "Newest"]].map(([v, t]) => h("option", { value: v }, t)));
  return { load, el: div("", div("filters", sort, brands, h("label", {}, h("input", { type: "checkbox", onchange: (e) => { f.inStock = e.target.checked; load(1); } }), " ", "In stock only")), grid, foot) };
}
export async function categoryPage({ id }) {
  const cats = await api.get("/categories");
  if (!Number(id)) return div("", h("h1", {}, "Categories"), div("cats", cats.map((c) => h("a", { href: `#/category/${c.id}` }, img(c.imageUrl), h("span", {}, c.name)))));
  const list = results(() => ({ categoryId: id })); list.load(1);
  return div("", h("h1", {}, cats.find((c) => c.id === Number(id))?.name ?? "Category"), list.el);
}
export async function searchPage(_p, query) {
  const input = h("input", { type: "search", value: query.get("q") ?? "", placeholder: "Search for milk, bread, soap…", "aria-label": "Search", maxLength: 60, autofocus: true }), list = results(() => ({ q: input.value.trim() }));
  const run = () => { history.replaceState(null, "", `#/search?q=${encodeURIComponent(input.value.trim())}`); if (input.value.trim()) list.load(1); };
  let wait; input.addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(run, 350); });
  if (input.value) list.load(1);
  return div("", h("form", { className: "searchform", role: "search", onsubmit: (e) => { e.preventDefault(); clearTimeout(wait); run(); input.blur(); } }, input), list.el);
}
export async function wishlistPage() {
  needLogin();
  const list = await api.get(`/wishlist?${at()}`);
  return div("", h("h1", {}, "Wish list"), list.length ? div("grid", list.map(card)) : muted("Press the heart on a product to save it here."));
}

const stars = (n) => h("span", { className: "stars", role: "img", "aria-label": `${n} of 5 stars` }, "★★★★★".slice(0, Math.round(n)) + "☆☆☆☆☆".slice(Math.round(n)));
const review = (r) => div("review", stars(r.rating), " ", h("b", {}, r.name), h("small", {}, ` · ${day(r.createdAt)}`), r.body && h("p", {}, r.body));
export async function productPage({ id }) {
  const p = await api.get(`/products/${id}`), photos = [p.imageUrl, ...(p.images ?? [])].filter(Boolean);
  const [similar, mine] = await Promise.all([api.get(`/products/${id}/similar?${at()}`).catch(() => []), session.token ? api.get(`/products/${id}/my-review`).catch(() => null) : null]);
  const big = img(photos[0], "big", p.name), waiting = store.marks.waiting.includes(p.id);
  const facts = [["Brand", p.brand], ["Made by", p.manufacturer], ["Country of origin", p.originCountry], ["Shelf life", p.shelfLife], ["Best before", p.expiresOn && day(p.expiresOn)], ["FSSAI", p.fssai]].filter(([, v]) => v);
  const more = div("");
  let page = 1;
  const older = button("All reviews", async () => { const r = await api.get(`/products/${p.id}/reviews?page=${page++}`); if (page === 2) more.replaceChildren(); more.append(...r.items.map(review)); older.hidden = !r.hasMore; });
  more.append(...(p.reviews ?? []).map(review));
  return div("product",
    div("", big, photos.length > 1 && div("thumbs", photos.map((src) => h("button", { type: "button", "aria-label": "Show this picture", onclick: () => (big.src = src) }, h("img", { src, alt: "" })))) ),
    div("", h("h1", {}, p.name), muted(label(p)), p.ratingCount > 0 && h("p", {}, stars(p.ratingAvg), ` ${p.ratingAvg} (${p.ratingCount})`),
      div("buy", div("", price(p), off(p) > 0 && h("small", { className: "good" }, `${off(p)}% off, you save ${rs(p.mrp - p.price)}`), muted("Inclusive of all taxes")), heart(p), qty(p)),
      p.stock === 0 ? [h("p", { className: "bad" }, "Out of stock"), button(waiting ? "We will tell you when it is back" : "Tell me when it is back", async () => { needLogin(); store.marks = waiting ? await api.del(`/stock-alerts/${p.id}`) : await api.put(`/stock-alerts/${p.id}`); refresh(); })]
        : !p.vendorOpen ? [h("p", { className: "bad" }, p.opensAt ? `Store is closed, opens at ${p.opensAt}` : "Store is closed right now"), p.vendorTakesLater && h("p", { className: "good" }, "You can order now and choose a later delivery time in the cart.")]
          : h("p", { className: p.stock <= 5 ? "warn" : "good" }, p.stock <= 5 ? `Only ${p.stock} left` : "In stock"),
      p.maxPerCustomer && muted(`Only ${p.maxPerCustomer} per customer a day`),
      p.variants?.length > 1 && div("variants", p.variants.map((v) => h("a", { href: `#/product/${v.id}`, "aria-current": v.id === p.id ? "true" : null, className: v.stock ? "" : "gone" }, label(v), h("small", {}, rs(v.price))))),
      panel(muted("Sold by"), h("b", {}, p.vendorName)),
      p.description && h("p", { className: "text" }, p.description),
      facts.length > 0 && h("dl", {}, facts.map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
      p.foodType && muted(p.foodType === "veg" ? "Veg" : "Non-veg"),
      p.returnDays > 0 && muted(`Can be returned within ${p.returnDays} days`),
      (p.ratingCount > 0 || mine?.allowed) && panel(h("h2", {}, "Reviews"), more, p.ratingCount > (p.reviews?.length ?? 0) && older, mine?.allowed && button(mine.review ? "Change your review" : "Rate this product", () => reviewDialog(p.id, p.name)))),
    similar.length > 0 && div("full", heading("Similar products"), row(similar)));
}
export async function reviewDialog(id, name) {
  const m = await api.get(`/products/${id}/my-review`);
  if (!m.allowed) return toast("You can rate a product after it was delivered to you.");
  const d = dialog(name, form([choices("rating", [5, 4, 3, 2, 1].map((n) => [String(n), "★".repeat(n)]), m.review && String(m.review.rating)), field("Your review (optional)", { kind: "area", name: "body", maxLength: 1000, value: m.review?.body ?? "" })], "Save", async (v) => {
    await api.put(`/products/${id}/my-review`, { rating: Number(v.rating), body: v.body }); d.close(); toast("Thank you for your review"); refresh();
  }));
}

/* ---------- cart ---------- */
const co = { coupon: "", slot: null, later: false, wallet: false, method: "", note: "", gst: false, gstin: "", business: "", businessAddress: "", key: newKey() };
export async function cartPage() {
  if (!store.cart.size) return panel(h("h1", {}, "Your cart is empty"), h("p", {}, "Add a few things and they will show up here."), h("a", { className: "btn primary", href: "#/" }, "Start shopping"));
  const options = await api.get("/checkout/options").catch(() => ({ coupons: [], slots: [] }));
  if (co.slot && !options.slots.some((s) => s.id === co.slot.id && s.date === co.slot.date && !s.isFull)) co.slot = null;
  if (!options.slots.length) co.later = false;
  const el = div("cart"), body = div(""), foot = div("checkout");
  const slotOf = () => co.slot && { id: co.slot.id, date: co.slot.date };
  let turn = 0;
  const load = async () => {
    if (!store.cart.size) return refresh();
    const mine = ++turn; foot.classList.add("busy");
    try {
      const q = await api.post("/cart/quote", { pincode: store.place.pincode, lat: store.place.lat, lng: store.place.lng, items: store.items(), couponCode: co.coupon, slot: slotOf(), useWallet: co.wallet });
      if (mine !== turn) return;
      for (const i of q.items) { const l = i.product && store.cart.get(i.productId); if (l) l.product = i.product; }
      draw(q);
    } catch (e) { if (mine === turn) { body.replaceChildren(panel(h("p", { className: "error" }, e.message), button("Try again", load), " ", h("a", { className: "btn", href: "#/location" }, "Change location"))); foot.replaceChildren(); } }
    finally { if (mine === turn) foot.classList.remove("busy"); }
  };
  let wait; const soon = () => { foot.classList.add("busy"); clearTimeout(wait); wait = setTimeout(load, 250); };

  const place = async (q) => {
    needLogin();
    try {
      const o = await api.post("/orders", { addressId: store.place.addressId, items: store.items(), paymentMethod: co.method, expectedTotal: q.total, idempotencyKey: co.key, note: co.note.trim(), couponCode: q.coupon && !q.coupon.problem ? q.coupon.code : "", slot: slotOf(), useWallet: co.wallet && q.wallet > 0,
        buyerGstin: co.gst ? co.gstin.trim().toUpperCase() : "", buyerName: co.gst ? co.business.trim() : "", buyerAddress: co.gst ? co.businessAddress.trim() : "" });
      Object.assign(co, { key: newKey(), coupon: "", slot: null, later: false, wallet: false, note: "", method: "" });
      store.clearCart();
      go(o.status === "awaiting_payment" ? `#/pay/${o.id}` : `#/order/${o.id}`);
    } catch (e) {
      // The same number is used until the server gives a definite answer, so that a second try after a timeout cannot order twice.
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) { co.key = newKey(); if (e.code === "phone_unverified") return phoneDialog(() => place(q)); load(); }
      throw e;
    }
  };
  const draw = (q) => {
    const methods = [q.codEnabled && ["cod", "Cash on delivery", "Pay when your order arrives"], q.onlineEnabled && ["online", "Pay online", "UPI, card or net banking. Your order starts at once."], q.upiEnabled && ["upi", q.onlineEnabled ? "UPI transfer" : "UPI", "Pay by QR or any UPI app, then share the UTR"]].filter(Boolean);
    if (!methods.some(([m]) => m === co.method)) co.method = methods[0]?.[0] ?? "";
    const shops = Map.groupBy ? Map.groupBy(store.cart.values(), (l) => l.product.vendorName) : [...store.cart.values()].reduce((m, l) => m.set(l.product.vendorName, [...(m.get(l.product.vendorName) ?? []), l]), new Map());
    const closed = [...store.cart.values()].some((l) => !l.product.vendorOpen), line = (a, b, c) => div(`line ${c ?? ""}`, h("span", {}, a), h("span", {}, b));
    const chip = (text, on, pick, disabled) => h("button", { type: "button", className: "chip", "aria-pressed": String(on), disabled, onclick: () => { pick(); load(); } }, text);
    const whenCard = (title, text, on, pick, disabled) => h("button", { type: "button", "aria-pressed": String(on), disabled, onclick: () => { pick(); load(); } }, h("b", {}, title), h("small", {}, text));
    if (closed && options.slots.length) co.later = true; // only a chosen time is possible
    const code = field("Coupon code", { value: "", maxLength: 20, autocapitalize: "characters" }), use = (c) => { co.coupon = c.trim().toUpperCase(); load(); };
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }), tomorrow = new Date(Date.now() + 864e5).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    body.replaceChildren(
      ...[...shops].map(([shop, lines]) => panel(h("h2", {}, shop), muted(`Delivery in about ${q.etaMinutes} minutes`), lines.map((l) => {
        const p = l.product, problem = q.items.find((i) => i.productId === p.id)?.problem;
        return div("item", img(p.imageUrl, "tiny"), div("grow", link(`#/product/${p.id}`, p.name), h("small", {}, label(p)), price(p), problem && h("small", { className: "bad" }, problem)), problem && !canBuy(p) || problem === "No longer available here" ? button("Remove", () => { store.setQty(p, 0); soon(); }) : qty(p, soon));
      }))),
      panel(h("h2", {}, "Coupon"), co.coupon ? [div("line", h("b", {}, co.coupon), button("Remove", () => use(""))), q.coupon?.problem ? h("p", { className: "bad" }, q.coupon.problem) : q.discount > 0 && h("p", { className: "good" }, `You save ${rs(q.discount)} with this coupon`)]
        : [h("form", { className: "inline", onsubmit: (e) => { e.preventDefault(); use(code.input.value); } }, code, h("button", { className: "btn" }, "Use")),
          options.coupons.map((c) => div("item", div("grow", h("b", {}, c.code), c.title && h("p", {}, c.title), h("small", {}, [c.kind === "percent" ? `${c.value / 100}% off` : `${rs(c.value)} off`, c.maxDiscount && `at most ${rs(c.maxDiscount)}`, c.minSubtotal > 0 && `from ${rs(c.minSubtotal)}`, c.firstOrderOnly && "first order only", c.endsOn && `until ${day(c.endsOn)}`].filter(Boolean).join(" · "))), button("Use", () => use(c.code))))]),
      panel(h("h2", {}, "Bill"), line("Items", rs(q.subtotal)), line("Delivery fee", q.deliveryFee ? rs(q.deliveryFee) : "FREE"), q.freeAbove && q.deliveryFee > 0 && h("small", { className: "warn" }, `Add ${rs(q.freeAbove - q.subtotal)} more for free delivery`),
        q.discount > 0 && line(`Coupon ${q.coupon?.code ?? ""}`, `-${rs(q.discount)}`, "good"),
        (q.walletUsable > 0 || co.wallet) && h("label", { className: "line good" }, h("span", {}, `Use ${rs(q.walletUsable)} from your wallet`), h("input", { type: "checkbox", checked: co.wallet, onchange: (e) => { co.wallet = e.target.checked; load(); } })), q.wallet > 0 && line("Wallet", `-${rs(q.wallet)}`, "good"),
        line("To pay", rs(q.total), "total"), q.savings > 0 && h("p", { className: "good" }, `You save ${rs(q.savings)} on this order`)),
      panel(div("line", div("", h("b", {}, store.place.addressId ? "Delivering to" : "Add a delivery address"), muted(store.place.label)), h("a", { className: "btn", href: "#/addresses" }, store.place.addressId ? "Change" : "Choose"))),
      panel(h("h2", {}, "When should it come?"), div("when", whenCard("Get it now", closed ? "A shop is closed now" : `In about ${q.etaMinutes} minutes, live on the map`, !co.later, () => { co.later = false; co.slot = null; }, closed),
        whenCard("Schedule delivery", !options.slots.length ? "No delivery times right now" : co.slot ? slotText(co.slot.startsAt, co.slot.endsAt) : "Choose a day and time", co.later, () => (co.later = true), !options.slots.length)),
        co.later && [...options.slots.reduce((m, s) => m.set(s.date, [...(m.get(s.date) ?? []), s]), new Map())].map(([d, list]) => [muted(d === today ? "Today" : d === tomorrow ? "Tomorrow" : day(d)), div("chips", list.map((s) => chip(slotText(s.startsAt, s.endsAt).split(", ").slice(1).join(", ") + (s.isFull ? " (full)" : ""), co.slot?.id === s.id && co.slot?.date === s.date, () => (co.slot = s), s.isFull)))])),
      panel(h("h2", {}, "Pay with"), methods.length ? choices("method", methods, co.method, (m) => { co.method = m; finish(q, methods); }) : h("p", { className: "bad" }, "No payment method is available right now"), q.codLimit && muted(`Cash on delivery is only for orders up to ${rs(q.codLimit)}`),
        field("Note for the store (optional)", { value: co.note, maxLength: 200, oninput: (e) => (co.note = e.target.value) })),
      panel(h("label", { className: "line" }, h("span", {}, h("b", {}, "Buying for a business?"), h("small", {}, "Get a bill with your GSTIN")), h("input", { type: "checkbox", checked: co.gst, onchange: (e) => { co.gst = e.target.checked; draw(q); } })),
        co.gst && [["gstin", "Your GSTIN", 15], ["business", "Business name", 120], ["businessAddress", "Registered address with pincode", 250]].map(([k, t, n]) => field(t, { value: co[k], maxLength: n, oninput: (e) => { co[k] = e.target.value; finish(q, methods); } }))),
    );
    finish(q, methods);
  };
  const finish = (q, methods) => {
    const gstReady = !co.gst || (co.gstin.trim().length === 15 && co.business.trim().length >= 3 && /\b[1-9]\d{5}\b/.test(co.businessAddress));
    const say = [q.subtotal < q.minOrder && `Minimum order here is ${rs(q.minOrder)}`, q.needsSlot && (options.slots.length ? (co.slot ? "A shop is closed at this time. Choose another delivery time above." : "A shop is closed now. Choose a delivery time above.") : "A shop is closed now."), !q.needsSlot && co.later && !co.slot && "Choose a delivery time above, or Get it now.", !gstReady && "Enter your 15-character GSTIN, business name and registered address with pincode"].filter(Boolean);
    foot.replaceChildren(...say.map((t) => h("p", { className: "warn" }, t)),
      !session.token ? h("a", { className: "btn primary wide", href: "#/login?next=cart" }, "Log in to order") : !store.place.addressId ? h("a", { className: "btn primary wide", href: "#/addresses" }, "Choose delivery address")
        : button(co.method === "cod" ? `Place order · ${rs(q.total)}` : `Continue to pay ${rs(q.total)}`, () => place(q), "primary wide", { disabled: !q.canCheckout || (co.later && !co.slot) || !co.method || !gstReady || !methods.length }));
  };
  el.append(h("h1", {}, "Your cart"), body, foot);
  body.append(muted("Loading…"));
  await load();
  return el;
}

/* ---------- paying ---------- */
export async function payPage({ id }, _q, live) {
  needLogin();
  const o = await api.get(`/orders/${id}`), done = (x) => x.status !== "awaiting_payment" || x.paymentStatus === "submitted";
  if (done(o)) { go(`#/order/${id}`, true); return div(""); }
  const due = muted(`Order ${o.code}` + (o.paymentDueAt ? ` · pay before ${when(o.paymentDueAt)}` : ""));
  if (o.paymentMethod === "online") {
    live(4, async () => { if (done(await api.post(`/orders/${id}/pay/check`))) go(`#/order/${id}`, true); });
    return div("", h("h1", {}, "Pay online"), panel(h("h2", {}, `Pay ${rs(o.total)}`), due, h("p", {}, "A secure Razorpay page opens. Pay there by UPI, card or net banking and then come back here."), button("Pay now", () => openLater(async () => (await api.post(`/orders/${id}/pay`)).url), "primary wide")),
      muted("This page goes on by itself. If money left your account but the order is cancelled, you get it back."));
  }
  live(15, async () => { if (done(await api.get(`/orders/${id}`))) go(`#/order/${id}`, true); });
  const qr = h("img", { className: "qr", alt: "UPI QR code" });
  if (o.upi.qrUrl) qr.src = o.upi.qrUrl; else api.picture(`/orders/${id}/upi-qr.png`).then((u) => (qr.src = u), (e) => toast(e.message));
  return div("", h("h1", {}, "Pay by UPI"),
    o.paymentStatus === "rejected" && panel(h("b", { className: "bad" }, "Your last payment was not accepted"), h("p", {}, o.payment?.note)),
    panel(h("h2", {}, `Step 1: Pay ${rs(o.total)}`), due, qr, div("center", h("b", {}, o.upi.id), muted(o.upi.name)), h("a", { className: "btn wide", href: o.upi.uri }, "Open a UPI app")),
    panel(h("h2", {}, "Step 2: Tell us you paid"), form([field("UTR / reference number", { name: "utr", required: true, minLength: 10, maxLength: 24, help: "The 12-digit number on your UPI receipt" }), field("Add payment screenshot", { kind: "file", name: "image", accept: "image/*" })], "Submit payment details", async (_v, f) => {
      await api.post(`/orders/${id}/payment`, await photoForm(f)); go(`#/order/${id}`, true);
    }), muted("We check every payment by hand. Your order starts once it is confirmed.")));
}
/** Phones make photos of many megabytes, and iPhones a kind the server does not take. So a photo is redrawn smaller as JPEG. */
export async function photoForm(form, extra = {}) {
  const data = new FormData(form), file = data.get("image");
  data.delete("image");
  for (const [k, v] of Object.entries(extra)) data.set(k, v);
  if (!file?.size) return data;
  const url = URL.createObjectURL(file);
  try {
    const pic = new Image(); pic.src = url; await pic.decode();
    const s = Math.min(1, 1600 / Math.max(pic.naturalWidth, pic.naturalHeight)), c = h("canvas", { width: Math.round(pic.naturalWidth * s), height: Math.round(pic.naturalHeight * s) }), g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(pic, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85));
    if (!blob) throw new Error();
    data.set("image", blob, "photo.jpg");
  } catch { throw new Error("That image couldn't be opened. Please choose another."); } finally { URL.revokeObjectURL(url); }
  return data;
}

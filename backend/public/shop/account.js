// Everything that belongs to a person: logging in, addresses, orders, wallet, notifications and profile.
import { api, at, button, choices, clock, confirmDialog, dialog, digits, div, field, form, h, icon, lang, link, logout, muted, openLater, panel, rs, session, setHindi, slotText, store, toast, tr, when } from "./lib.js";
import { afterLogin, go, needLogin, refresh } from "./app.js";
import { photoForm, reviewDialog } from "./shop.js";

/* ---------- logging in ---------- */
const email = (value = "") => field("Email", { kind: "email", name: "email", required: true, maxLength: 120, autocomplete: "email", value });
const password = (label, autocomplete) => field(label, { kind: "password", name: "password", required: true, minLength: autocomplete === "new-password" ? 8 : 1, maxLength: 128, autocomplete, help: autocomplete === "new-password" ? "At least 8 characters" : null });
const code = () => field("6-digit code", { name: "code", required: true, autocomplete: "one-time-code", ...digits(6) });
const phone = (label, value = "") => field(label, { kind: "tel", name: "phone", required: true, value, ...digits(10) });
const page = (title, body, ...kids) => div("narrow", h("img", { src: "/logo.png", alt: "Sukoon Mart", className: "logo" }), h("h1", {}, title), body && muted(body), kids);
const test = (devCode) => devCode && h("p", { className: "warn" }, `Test mode: your code is ${devCode}`);
/** Where to go after logging in stays in the address, also on the way over signing up. */
const also = (to) => { const q = location.hash.split("?")[1]; return `#/${to}${q ? `?${q}` : ""}`; };
async function enter(r) { session.token = r.token; await afterLogin(); }
const terms = () => muted("By creating an account you confirm that you are 18 or older and agree to our terms and privacy policy.", " ", link("/terms", "Terms"), " · ", link("/privacy", "Privacy"));

export async function loginPage() {
  return page("Log in", "Log in with your mobile number or email", form([field("Mobile number or email", { name: "login", required: true, maxLength: 120, autocomplete: "username" }), password("Password", "current-password")], "Log in", async (v) => enter(await api.post("/auth/login", v))),
    div("center", link(also("forgot"), "Forgot password?")), div("center", link(also("signup"), "New here? Create an account")));
}
/** The second step sends the same details again with the code. Nothing half-finished is stored on the server. */
function twoSteps(first, title, body) {
  const box = div("");
  const ask = (v) => {
    const start = () => box.replaceChildren(first(v, async (values) => { const r = await values.send(); confirm(values, r.devCode); }));
    const confirm = (values, devCode) => box.replaceChildren(page(title, body(values)), test(devCode) || "", form([code(), ...(values.more ?? [])], values.button, (c) => values.finish(c)),
      button("Resend code", async () => { const r = await values.send(); confirm(values, r.devCode); toast("We have sent a new code"); }, "wide"), button("Change details", () => ask(values.v), "wide"));
    start();
  };
  ask({});
  return box;
}
export async function signupPage(_p, query) {
  const invite = query.get("invite") ?? "";
  return twoSteps((v, next) => page("Create your account", "We will email you a code to confirm it's you",
    form([field("Your name", { name: "name", required: true, maxLength: 80, autocomplete: "name", value: v.name ?? "" }), phone("Mobile number", v.phone), email(v.email), password("Choose a password", "new-password"), field("Invite code (optional)", { name: "referralCode", maxLength: 12, value: v.referralCode ?? invite, autocapitalize: "characters" }), terms()], "Send code",
      (d) => next({ v: d, email: d.email, send: () => api.post("/auth/signup/code", d), button: "Create account", finish: async (c) => enter(await api.post("/auth/signup", { ...d, code: c.code })) })),
    div("center", link(also("login"), "Already have an account? Log in")), muted("Do you want to sell? Use our Android app and choose Vendor on the login page.")),
  "Check your email", (d) => `Enter the code sent to ${d.email}. Look in the spam folder too.`);
}
export async function forgotPage() {
  return twoSteps((v, next) => page("Forgot password?", "Enter the email of your account and we will send you a code",
    form([email(v.email)], "Send code", (d) => next({ v: d, email: d.email, send: () => api.post("/auth/password/code", d), more: [password("New password", "new-password")], button: "Save and log in", finish: async (c) => enter(await api.post("/auth/password", { ...d, ...c })) })),
    div("center", link(also("login"), "Back to login"))),
  "Set a new password", (d) => `If ${d.email} has an account, we have sent it a code. Look in the spam folder too.`);
}
/** Asked by the server before the first order, when the owner wants real numbers. */
export async function phoneDialog(onDone) {
  const me = await api.get("/me"), body = div("");
  const d = dialog("Confirm your mobile number", body);
  const ask = () => body.replaceChildren(muted("The shop needs a working number for your order. We send you a code by SMS. You only do this once."), form([phone("Mobile number", me.phone)], "Send code", async (v) => {
    const r = await api.post("/me/phone/code", v);
    body.replaceChildren(muted(`Enter the code we sent by SMS to +91 ${v.phone}`), test(r.devCode) || "", form([code()], "Confirm", async (c) => { await api.post("/me/phone", { ...v, ...c }); d.close(); await onDone(); }), button("Change number", ask, "wide"));
  }));
  ask();
}

/* ---------- where to deliver ---------- */
export async function locationPage() {
  const areas = await api.get("/areas").catch(() => []);
  const choose = async (pincode, label) => {
    const { area } = await api.get(`/areas/check?pincode=${encodeURIComponent(pincode)}`);
    if (!area) throw new Error(`We don't deliver to ${pincode} yet. Try one of the areas below.`);
    store.setPlace({ pincode, label: label ?? `${area.name}, ${area.city}` }); go("#/", true);
  };
  return div("narrow", h("h1", {}, "Where should we deliver?"), form([field("Pincode", { name: "pincode", required: true, value: store.place?.pincode ?? "", autocomplete: "postal-code", ...digits(6) })], "Continue", (v) => choose(v.pincode)),
    session.token && h("a", { className: "btn wide", href: "#/addresses" }, "Your saved addresses"),
    areas.length > 0 && [h("h2", {}, "We deliver here"), areas.map((a) => button(`${a.name}, ${a.city} · ${a.pincode}`, () => choose(a.pincode, `${a.name}, ${a.city}`), "wide left"))]);
}
const oneLine = (a) => [a.line1, a.landmark, a.city, a.pincode].filter(Boolean).join(", ");
const pick = (a) => store.setPlace({ pincode: a.pincode, label: `${a.label} · ${a.line1}`, addressId: a.id, lat: a.lat, lng: a.lng });
export async function addressesPage() {
  needLogin("addresses");
  const list = await api.get("/addresses"), back = () => (store.cart.size ? go("#/cart", true) : go("#/", true));
  return div("", h("h1", {}, "Delivery address"), h("a", { className: "btn primary wide", href: "#/address/0" }, "Add new address"),
    list.map((a) => panel(div("item", div("grow", h("b", {}, a.label), a.id === store.place?.addressId && [" ", h("span", { className: "pill good" }, "Selected")], h("p", {}, `${a.recipient}, ${a.phone}`), muted(oneLine(a)), !a.serviceable && h("p", { className: "bad" }, "We don't deliver here yet"))),
      div("chips", a.serviceable && button("Deliver here", () => { pick(a); back(); }, "primary"), h("a", { className: "btn", href: `#/address/${a.id}` }, "Edit"),
        button("Delete", () => confirmDialog("Delete this address?", oneLine(a), "Delete", async () => { await api.del(`/addresses/${a.id}`); if (store.place?.addressId === a.id) store.setPlace({ pincode: a.pincode, label: a.pincode }); refresh(); }))))),
    h("a", { className: "btn wide", href: "#/location" }, "Just browse another area"));
}
export async function addressPage({ id }) {
  needLogin("addresses");
  const old = Number(id) ? (await api.get("/addresses")).find((a) => a.id === Number(id)) : null, a = old ?? { label: "Home", pincode: store.place?.pincode ?? "" };
  let spot = a.lat != null ? { lat: a.lat, lng: a.lng } : { lat: null, lng: null };
  const said = h("small", { className: "good" }, a.lat != null ? "The exact place is saved" : "");
  const here = button("Use my current location", async () => {
    const p = await new Promise((ok, no) => (navigator.geolocation ? navigator.geolocation.getCurrentPosition(ok, () => no(new Error("Couldn't find your location. Turn on location or type the pincode.")), { enableHighAccuracy: true, timeout: 12000 }) : no(new Error("Couldn't find your location. Turn on location or type the pincode."))));
    spot = { lat: p.coords.latitude, lng: p.coords.longitude }; said.textContent = tr("The exact place is saved with this address. Type the address too.");
  }, "wide");
  const f = (label, name, max, more) => field(label, { name, value: a[name] ?? "", maxLength: max, required: true, ...more });
  return div("narrow", h("h1", {}, old ? "Edit address" : "New address"), here, said,
    form([choices("label", [["Home", "Home"], ["Work", "Work"], ["Other", "Other"]], ["Home", "Work"].includes(a.label) ? a.label : "Other"), f("House no., building, street", "line1", 250, { autocomplete: "street-address" }), f("Landmark (optional)", "landmark", 120, { required: false }), f("City", "city", 60, { autocomplete: "address-level2" }),
      f("Pincode", "pincode", 6, { autocomplete: "postal-code", ...digits(6) }), f("Receiver's name", "recipient", 80, { autocomplete: "name" }), phone("Receiver's mobile", a.phone)], "Save address", async (v) => {
      const saved = old ? await api.put(`/addresses/${old.id}`, { ...v, ...spot }) : await api.post("/addresses", { ...v, ...spot });
      if (!saved.serviceable) toast("We don't deliver here yet"); else if (!old || store.place?.addressId === old.id) pick(saved);
      go(saved.serviceable && !old && store.cart.size ? "#/cart" : "#/addresses", true);
    }));
}

/* ---------- orders ---------- */
const STATUS = { awaiting_payment: "Waiting for payment", placed: "Order placed", accepted: "Accepted by store", packed: "Packed", out_for_delivery: "Out for delivery", delivered: "Delivered", cancelled: "Cancelled", refunded: "Refunded" };
const STEPS = ["placed", "accepted", "packed", "out_for_delivery", "delivered"];
const PROBLEMS = { missing: "Something is missing", wrong: "Wrong product", damaged: "Damaged or spoiled", expired: "Past its use-by date", late: "Late or not delivered", payment: "Problem with the payment", other: "Something else" };
const FAILED = { not_home: "Nobody was at the address", refused: "The customer refused it", address: "The address could not be found", other: "Something else" };
const RETURNS = { requested: "Waiting for an answer", approved: "Approved, will be collected", collected: "Collected", declined: "Not accepted", withdrawn: "Taken back" };
const isOpen = (o) => !["delivered", "cancelled", "refunded"].includes(o.status);
const headline = (o) => (o.status === "awaiting_payment" && o.paymentStatus === "submitted" ? "Checking payment" : STATUS[o.status]);
const pill = (s) => h("span", { className: `pill ${s === "delivered" ? "good" : ["cancelled", "refunded"].includes(s) ? "bad" : "wait"}` }, STATUS[s] ?? s);
async function again(id) {
  const r = await api.get(`/orders/${id}/again?${at()}`);
  if (!r.items.length) throw new Error("Nothing from this order can be bought right now. The shop may be closed or out of stock.");
  r.items.forEach((i) => store.setQty(i.product, Math.max(i.qty, store.qty(i.product.id))));
  if (r.missing.length) toast(tr("Some items are not available") + ": " + r.missing.join(", "));
  go("#/cart");
}
export async function ordersPage() {
  needLogin("orders");
  const list = div("stack"), foot = div("center");
  let n = 0;
  const load = async () => {
    const r = await api.get(`/orders?page=${++n}`);
    list.append(...r.items.map((o) => h("a", { className: "panel order", href: `#/order/${o.id}` }, div("line", h("b", {}, headline(o)), h("b", {}, rs(o.total))), h("small", {}, `${o.code} · ${when(o.createdAt)}`), h("p", {}, o.vendorOrders.flatMap((s) => s.items).map((i) => `${i.qty} × ${i.name}`).join(", ")))));
    foot.replaceChildren(...(r.hasMore ? [button("Show older orders", load)] : []));
  };
  await load();
  return div("", h("h1", {}, "Your orders"), list.children.length ? [list, foot] : [muted("No orders yet"), h("a", { className: "btn primary", href: "#/" }, "Start shopping")]);
}
export async function orderPage({ id }, _q, live) {
  needLogin(`order/${id}`);
  const box = div("stack");
  let shown = "";
  const show = (o) => { const now = JSON.stringify(o); if (now !== shown && !(shown && box.contains(document.activeElement) && document.activeElement.matches("input"))) { shown = now; box.replaceChildren(...drawOrder(o, show)); } };
  show(await api.get(`/orders/${id}`));
  live(8, async () => { if (isOpen(JSON.parse(shown))) show(await api.get(`/orders/${id}`)); });
  return box;
}
function drawOrder(o, show) {
  const pays = o.status === "awaiting_payment" && ["awaiting", "rejected"].includes(o.paymentStatus), live = o.vendorOrders.filter((s) => s.status !== "cancelled");
  const line = (a, b, c = "") => div(`line ${c}`, h("span", {}, a), h("span", {}, b));
  return [
    div(`hero ${o.status === "cancelled" ? "red" : ""}`, h("h1", {}, headline(o)), h("p", {}, pays ? `Pay ${rs(o.total)} to confirm your order` : o.status === "awaiting_payment" ? "We are confirming your payment. This page updates by itself."
      : isOpen(o) && o.slotStart ? `Arrives ${slotText(o.slotStart, o.slotEnd)}` : isOpen(o) ? `Usually delivered within ${o.etaMinutes} minutes` : `Ordered ${when(o.createdAt)}`)),
    pays && h("a", { className: "btn primary wide", href: `#/pay/${o.id}` }, `Pay ${rs(o.total)}`),
    o.needsRefundUpi && panel(h("h2", {}, "Where should we send your refund?"), refundUpi("", async () => show(await api.get(`/orders/${o.id}`)))),
    ...o.vendorOrders.map((s) => shopPart(o, s, show)),
    !isOpen(o) && button("Order again", () => again(o.id), "primary wide"),
    panel(h("h2", {}, "Bill"), line("Items", rs(o.subtotal)), line("Delivery fee", o.deliveryFee ? rs(o.deliveryFee) : "FREE"), o.discount > 0 && line(`Coupon ${o.couponCode}`, `-${rs(o.discount)}`, "good"), o.wallet > 0 && line("Wallet", `-${rs(o.wallet)}`, "good"), line("Total", rs(o.total), "total"),
      o.payable !== o.total && o.payable > 0 && line("After changes", rs(o.payable), "total"), muted(o.paymentMethod === "cod" ? "Cash on delivery" : (o.paymentMethod === "online" ? "Paid online" : "UPI") + (o.payment ? ` · ${o.payment.utr}` : ""))),
    o.vendorOrders.some((s) => ["out_for_delivery", "delivered", "refunded"].includes(s.status)) && button("Download bill (PDF)", () => openLater(async () => (await api.post(`/orders/${o.id}/invoice`)).path), "wide"),
    panel(h("h2", {}, "Delivery address"), h("p", {}, `${o.address.recipient}, ${o.address.phone}`), muted(oneLine(o.address))),
    o.supportPhone && h("a", { className: "btn wide", href: `tel:+91${o.supportPhone}` }, "Call support"),
    o.supportWhatsapp && h("a", { className: "btn wide", target: "_blank", rel: "noopener", href: `https://wa.me/91${o.supportWhatsapp}?text=${encodeURIComponent(`Order ${o.code}: `)}` }, "WhatsApp support"),
    o.paymentStatus !== "submitted" && live.length > 0 && live.every((s) => ["placed", "awaiting_payment"].includes(s.status)) && button("Cancel order", () => confirmDialog("Cancel this order?", "This cancels every item in the order.", "Cancel order", async () => show(await api.post(`/orders/${o.id}/cancel`, { reason: "Cancelled by customer" }))), "danger wide"),
  ].filter(Boolean);
}
function shopPart(o, s, show) {
  const now = STEPS.indexOf(s.status), returns = (s.returns ?? []).filter((r) => r.status !== "withdrawn");
  return panel(
    div("line", h("b", {}, s.storeName), pill(s.status)),
    s.cancelReason && h("p", { className: "bad" }, `Reason: ${s.cancelReason}`),
    (s.refunds ?? []).map((r) => [r.detail && muted(`Refunded: ${r.detail}`), h("p", { className: "warn" }, r.status === "processed" ? `Refund of ${rs(r.amount)} sent · ref ${r.reference}` : r.status === "pending" ? `Refund of ${rs(r.amount)} is being processed` : `Refund closed: ${r.reference}`)]),
    s.status === "packed" && s.deliveryProblem && h("p", { className: "bad" }, `We could not deliver your order: ${FAILED[s.deliveryProblem]}. Please call the shop.`),
    s.deliveryCode && div("box", muted("Delivery code"), h("b", { className: "code" }, [...s.deliveryCode].join(" ")), h("small", {}, "Tell it to the delivery person only after you have received your order.")),
    s.rider && [div("line", div("", muted("Delivery person"), h("b", {}, s.rider.name)), h("a", { className: "btn", href: `tel:+91${s.rider.phone}`, "aria-label": `Call ${s.rider.name}` }, `Call ${s.rider.name}`)), s.rider.place && map(s.rider.place, o.address)],
    now >= 0 && h("ol", { className: "track" }, STEPS.map((step, i) => h("li", { className: i < now ? "done" : i === now ? "done now" : "" }, h("span", {}, STATUS[step]), h("small", {}, ((e) => (e ? when(e.createdAt) : ""))((s.events ?? []).findLast((x) => x.status === step)))))),
    s.items.map((i) => [div("line", h("span", {}, `${i.qty} × ${i.name} (${i.unit})`), h("span", {}, rs(i.lineTotal))), s.status === "delivered" && i.productId > 0 && button("Rate this product", () => reviewDialog(i.productId, i.name), "small")]),
    (s.removals ?? []).map((r) => h("p", { className: "warn" }, `Removed by the shop: ${r.qty} × ${r.name} (${rs(r.amount)}). ${r.reason}`)),
    (s.complaints ?? []).map((c) => div("box peach", h("b", {}, `You reported: ${PROBLEMS[c.kind]}`), h("p", {}, c.detail), h("b", { className: c.status === "open" ? "muted" : "good" }, c.status === "open" ? "We are looking into it and will answer here." : `Answer: ${c.reply}`))),
    returns.map((r) => div("box", h("b", {}, r.kind === "replace" ? "Replacement" : "Return"), h("p", {}, r.items), h("b", { className: r.status === "declined" ? "bad" : "good" }, RETURNS[r.status] ?? (r.kind === "replace" ? "Replaced" : "Refund started")), r.reply && h("p", {}, `Answer: ${r.reply}`),
      ["requested", "approved"].includes(r.status) && button("I want to keep it", async () => show(await api.post(`/orders/${o.id}/return/${r.id}/withdraw`)), "small"))),
    div("chips", s.returnUntil && !returns.some((r) => ["requested", "approved", "collected"].includes(r.status)) && button("Return or replace", () => returnDialog(o, s, show)),
      now >= 0 && !(s.complaints ?? []).some((c) => c.status === "open") && button("Report a problem", () => problemDialog(o, s, show))));
}
const photo = () => field("Add a photo (optional)", { kind: "file", name: "image", accept: "image/*" });
function problemDialog(o, s, show) {
  const kinds = s.status === "delivered" ? Object.keys(PROBLEMS) : ["late", "other"];
  const d = dialog("What went wrong?", form([choices("kind", kinds.map((k) => [k, PROBLEMS[k]])), field("Tell us more: which product, and what is wrong?", { kind: "area", name: "detail", required: true, maxLength: 1000 }), photo()], "Send", async (_v, f) => {
    show(await api.post(`/orders/${o.id}/problem`, await photoForm(f, { vendorOrderId: s.id }))); d.close();
  }));
}
function returnDialog(o, s, show) {
  const count = new Map();
  const d = dialog("Return or replace", muted(`Possible until ${when(s.returnUntil)}. Keep the product unused, with its tags and packing.`), form([choices("kind", [["return", "I want my money back"], ["replace", "I want a new one"]], "return"),
    s.items.map((i) => { const left = i.qty - (i.refundedQty ?? 0); return i.isReturnable && left > 0 ? field(`${i.name} (${i.unit})`, { kind: "number", min: 0, max: left, value: 0, inputMode: "numeric", oninput: (e) => count.set(i.id, Number(e.target.value)) }) : muted(`${i.name}: `, tr("Cannot be returned")); }),
    field("Why?", { kind: "area", name: "detail", required: true, maxLength: 500 }), photo()], "Send", async (_v, f) => {
    const items = [...count].filter(([, qty]) => qty > 0).map(([id, qty]) => ({ id, qty }));
    if (!items.length) throw new Error("Choose what to return");
    show(await api.post(`/orders/${o.id}/return`, await photoForm(f, { vendorOrderId: s.id, items: JSON.stringify(items) }))); d.close();
  }));
}

/** A small OpenStreetMap picture with the delivery person and the customer's address. Pressing it opens a map app. */
function map(rider, home) {
  const TILE = 256, W = Math.min(600, document.getElementById("page").clientWidth - 60), H = 220;
  const x = (lng, z) => ((lng + 180) / 360) * TILE * 2 ** z, y = (lat, z) => { const r = (Math.min(85, Math.max(-85, lat)) * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * TILE * 2 ** z; };
  const to = home.lat != null && home.lng != null ? home : null;
  let z = to ? 17 : 15;
  while (to && z > 4 && (Math.abs(x(rider.lng, z) - x(to.lng, z)) > W - 90 || Math.abs(y(rider.lat, z) - y(to.lat, z)) > H - 90)) z--;
  const end = to ?? rider, cx = (x(rider.lng, z) + x(end.lng, z)) / 2 - W / 2, cy = (y(rider.lat, z) + y(end.lat, z)) / 2 - H / 2, tiles = [];
  for (let i = Math.floor(cx / TILE); i * TILE < cx + W; i++) for (let j = Math.floor(cy / TILE); j * TILE < cy + H; j++) tiles.push(h("img", { src: `https://tile.openstreetmap.org/${z}/${i}/${j}.png`, alt: "", referrerPolicy: "origin", style: `left:${i * TILE - cx}px;top:${j * TILE - cy}px` }));
  const pin = (p, name, cls) => h("span", { className: `pin ${cls}`, style: `left:${x(p.lng, z) - cx}px;top:${y(p.lat, z) - cy}px` }, icon(name));
  return h("figure", { className: "mapbox" }, h("a", { className: "map", style: `width:${W}px;height:${H}px`, target: "_blank", rel: "noopener", "aria-label": "Map with the delivery person", href: `https://www.google.com/maps/search/?api=1&query=${rider.lat},${rider.lng}` }, tiles, to && pin(to, "home", "orange"), pin(rider, "place", "")),
    h("figcaption", {}, `Seen at ${clock(rider.seenAt)}`, " · ", h("a", { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener" }, "© OpenStreetMap")));
}

/* ---------- notifications, wallet, profile ---------- */
export async function newsPage() {
  needLogin("news");
  const list = div("stack"), foot = div("center");
  let n = 0;
  const load = async () => {
    const r = await api.get(`/me/notifications?side=customer&page=${++n}`);
    if (n === 1 && r.items[0] && !r.items[0].seen) api.post("/me/notifications/seen", { side: "customer", upTo: r.items[0].id }).catch(() => {});
    list.append(...r.items.map((i) => { const to = i.orderId ? `#/order/${i.orderId}` : i.productId ? `#/product/${i.productId}` : null; return h(to ? "a" : "div", { className: `panel order ${i.seen ? "" : "new"}`, href: to }, h("b", {}, i.title), h("p", {}, i.body), h("small", {}, when(i.createdAt))); }));
    foot.replaceChildren(...(r.hasMore ? [button("Show older ones", load)] : []));
  };
  await load();
  return div("", h("h1", {}, "Notifications"), list.children.length ? [list, foot] : muted("News about your orders appears here."));
}
const ENTRY = { referral: "Reward for inviting a friend", welcome: "Welcome reward", spent: "Used for an order", returned: "Back from an order", admin: "From Sukoon Mart" };
export async function walletPage() {
  needLogin("wallet");
  const w = await api.get("/me/wallet"), i = w.invite, url = i && `${location.origin}/?invite=${i.code}`;
  return div("stack", h("h1", {}, "Wallet and invitations"), div("hero", h("p", {}, "In your wallet"), h("strong", {}, rs(w.balance)), h("p", {}, `Pays up to ${w.maxPercent}% of an order. It cannot be paid out.`)),
    i && panel(h("h2", {}, "Invite a friend"), i.reward > 0 && h("p", {}, `You get ${rs(i.reward)} when their first order is delivered.`), i.welcome > 0 && h("p", {}, `Your friend gets ${rs(i.welcome)}.`), i.minOrder > 0 && muted(`The first order must be at least ${rs(i.minOrder)}.`), h("b", { className: "code" }, i.code),
      button("Share your code", async () => {
        const text = tr(`Order groceries with Sukoon Mart. Enter my invite code ${i.code} when you create your account.`);
        if (navigator.share) await navigator.share({ text, url }).catch((e) => { if (e.name !== "AbortError") throw e; }); else { await navigator.clipboard.writeText(`${text} ${url}`); toast("Copied. Paste it in a message."); }
      }, "primary wide"), i.invited > 0 && muted(`${i.invited} joined with your code · ${i.rewarded} rewards`)),
    w.entries.length ? panel(w.entries.map((e) => div("line", div("", h("b", {}, ENTRY[e.type]), h("small", {}, [e.orderCode, e.note, when(e.createdAt)].filter(Boolean).join(" · "))), h("b", { className: e.amount > 0 ? "good" : "" }, (e.amount > 0 ? "+" : "") + rs(e.amount))))) : muted("Nothing in your wallet yet."));
}
const refundUpi = (saved, done) => form([field("Your UPI ID", { name: "upi", value: saved, maxLength: 80, inputMode: "email", autocapitalize: "none", help: "For example name@bank. We send refunds of cash and UPI orders here." })], "Save UPI ID", async (v) => { const u = await api.put("/me/refund-upi", { upi: v.upi.trim() }); toast("Saved"); await done(u); });
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone;
let install = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); install = e; });
const installHelp = () => !standalone() && (install || /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) && panel(h("h2", {}, "Put Sukoon Mart on your home screen"),
  install ? button("Install", async () => { await install.prompt(); install = null; refresh(); }, "primary") : h("p", {}, "In Safari, press the Share button and then Add to Home Screen."));
export async function profilePage() {
  const language = button(lang.hindi ? "English" : "हिंदी", () => setHindi(!lang.hindi), "wide"), config = await api.get("/app/config").catch(() => ({}));
  const pages = div("links", [["/privacy", "Privacy"], ["/terms", "Terms"], ["/refunds", "Refunds"], ["/delivery", "Delivery"], ["/contact", "Contact"]].map(([u, t]) => link(u, t)));
  const help = [config.supportPhone && h("a", { className: "btn wide", href: `tel:+91${config.supportPhone}` }, "Call support"), config.supportWhatsapp && h("a", { className: "btn wide", target: "_blank", rel: "noopener", href: `https://wa.me/91${config.supportWhatsapp}` }, "WhatsApp support")];
  if (!session.token) return div("narrow stack", h("h1", {}, "Profile"), h("a", { className: "btn primary wide", href: "#/login" }, "Log in"), h("a", { className: "btn wide", href: "#/signup" }, "Create an account"), help, installHelp(), language, pages);
  const u = await api.get("/me");
  return div("narrow stack", h("h1", {}, u.name || "Profile"), muted(`+91 ${u.phone} · ${u.email}`),
    div("menu", [["#/orders", "Your orders"], ["#/addresses", "Delivery addresses"], ["#/news", "Notifications"], ["#/wallet", "Wallet and invitations"], ["#/wishlist", "Wish list"]].map(([to, t]) => link(to, t))),
    panel(form([field("Your name", { name: "name", required: true, maxLength: 80, value: u.name })], "Save", async (v) => { await api.patch("/me", v); toast("Saved"); refresh(); })),
    panel(refundUpi(u.refundUpi, () => {})),
    panel(h("label", { className: "line" }, h("span", {}, h("b", {}, "Tell me about offers"), h("small", {}, "News about your orders always comes.")), h("input", { type: "checkbox", checked: u.wantsOffers, onchange: async (e) => { const box = e.target; try { await api.put("/me/offers", { on: box.checked }); } catch (x) { box.checked = !box.checked; toast(x.message); } } }))),
    help, installHelp(), language, button("Log out", async () => { await api.post("/auth/logout").catch(() => {}); logout(); go("#/", true); refresh(); }, "wide"), pages, div("center", link("/delete-account", "Delete account")));
}

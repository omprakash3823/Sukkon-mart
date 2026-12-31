import { may, me, actions, api, button, confirmDialog, dialog, formDialog, formEl, h, inr, label, openFile, pct, pill, table, toast, when } from "./lib.js";

const head = (title, ...tools) => h("div", { className: "head" }, h("h1", {}, title), h("div", { className: "tools" }, tools));
/** A searchable, filterable, paged list. */
function list({ title, path, statuses, people, search, render, tools = [] }) {
  return async (reload) => {
    const st = { q: "", status: "", page: 1 }, body = h("div");
    const draw = async () => {
      try {
        const r = await api.get(`${path}?${new URLSearchParams(st)}`);
        body.replaceChildren(render(r.items, draw), h("div", { className: "pager" },
          st.page > 1 && button("Previous", () => { st.page--; return draw(); }, ""), r.hasMore && button("Next", () => { st.page++; return draw(); }, "")));
      } catch (e) { body.replaceChildren(h("p", { className: "error" }, e.message)); }
    };
    let t;
    const reset = () => { st.page = 1; return draw(); };
    await draw();
    return [head(title,
      search && h("input", { type: "search", placeholder: search, "aria-label": search, oninput: (e) => { st.q = e.target.value; clearTimeout(t); t = setTimeout(reset, 300); } }),
      statuses && h("select", { "aria-label": "Status", onchange: (e) => { st.status = e.target.value; reset(); } }, h("option", { value: "" }, "All"), statuses.map((s) => h("option", { value: s }, label(s)))),
      people && h("select", { "aria-label": "Person", onchange: (e) => { st.status = e.target.value; reset(); } }, h("option", { value: "" }, "Everyone"), people.map((a) => h("option", { value: a.id }, a.name || a.username))),
      tools), body];
  };
}
const done = (msg, ...after) => async () => { toast(msg); for (const f of after) await f(); };

const stateField = async (value, auto) => ({ name: "stateCode", label: "State", type: "select", value: value ?? "", options: [["", auto], ...(await api.get("/states")).map(([c, n]) => [c, `${n} (${c})`])] });

/* ---------- dashboard ---------- */
function salesChart(all) {
  const small = matchMedia("(max-width:800px)").matches, daily = small ? all.slice(-7) : all; // 14 bars are too thin to read on a phone
  const W = small ? 380 : 760, H = 190, base = 160, max = Math.max(...daily.map((d) => d.sales), 1), step = W / daily.length, ns = "http://www.w3.org/2000/svg";
  const s = (tag, a, text) => { const e = document.createElementNS(ns, tag); for (const k in a) e.setAttribute(k, a[k]); if (text != null) e.textContent = text; return e; };
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": `Delivered sales for the last ${daily.length} days` });
  svg.append(s("line", { x1: 0, x2: W, y1: base, y2: base, stroke: "#dfe6da" }));
  daily.forEach((d, i) => {
    const tall = (d.sales / max) * 130, x = i * step + step / 2;
    const bar = s("rect", { x: x - 14, y: base - tall, width: 28, height: tall, rx: 4, fill: "#3f9a14" });
    bar.append(s("title", {}, `${d.day}: sales ${inr(d.sales)}, commission ${inr(d.commission)}`)); svg.append(bar);
    if (d.sales) svg.append(s("text", { x, y: base - tall - 5, "text-anchor": "middle" }, inr(Math.round(d.sales / 100) * 100)));
    svg.append(s("text", { x, y: H - 12, "text-anchor": "middle" }, new Date(d.day + "T00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })));
  });
  return svg;
}
async function dashboard() {
  const d = await api.get("/dashboard"), stat = (t, v, c = "") => h("div", { className: `stat ${c}` }, h("span", {}, t), h("b", {}, v));
  const mine = myPages(), todo = (t, v, page) => mine[page] ? h("a", { href: `#${page}`, className: `stat ${v ? "due" : ""}` }, h("span", {}, t), h("b", {}, v)) : stat(t, v);
  if (me.role === "orders") return [head("Dashboard"), h("div", { className: "stats work" }, stat("Orders today", d.ordersToday), stat("Open orders", d.openOrders), todo("Not accepted in time", d.lateOrders, "orders"), todo("Came back undelivered", d.notDelivered, "orders"), todo("Problems to answer", d.problemsOpen, "problems"), todo("Returns open", d.returnsOpen, "returns"))];
  return [head("Dashboard"),
    h("div", { className: "stats" }, stat("My commission", inr(d.commission), "hero"), stat("Total sales (delivered)", inr(d.totalSales)), stat("My store sales", inr(d.ownStoreSales)), stat("Vendor earnings", inr(d.vendorEarnings)), stat("Delivery fees", inr(d.deliveryFees)), stat("Long-distance charges", inr(d.rangeFees)), stat("Paid for coupons", inr(d.couponCost)), stat("Paid from wallets", inr(d.walletCost)), stat("Still in wallets", inr(d.walletOpen))),
    h("div", { className: "card" }, h("h2", {}, `Delivered sales, last ${matchMedia("(max-width:800px)").matches ? 7 : 14} days`), salesChart(d.daily)),
    h("div", { className: "stats work" }, stat("Orders today", d.ordersToday), stat("Open orders", d.openOrders), todo("Not accepted in time", d.lateOrders, "orders"), todo("Came back undelivered", d.notDelivered, "orders"), todo("Payments to verify", d.paymentsToVerify, "payments"), todo("Refunds pending", d.refundsPending, "refunds"), todo("Problems to answer", d.problemsOpen, "problems"), todo("Returns open", d.returnsOpen, "returns"), todo("Vendors to approve", d.vendorsPending, "vendors"), todo("Long-distance requests", d.rangesPending, "ranges"), stat("Customers", d.customers))];
}

/* ---------- profit on the goods of my own store ---------- */
let profitDays = 30;
async function profit(reload) {
  const r = await api.get(`/profit?days=${profitDays}`), stat = (t, v, c = "") => h("div", { className: `stat ${c}` }, h("span", {}, t), h("b", {}, v));
  return [head("Profit", h("select", { "aria-label": "Period", onchange: (e) => { profitDays = Number(e.target.value); reload(); } }, [[1, "Today"], [7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"], [365, "Last 365 days"]].map(([v, t]) => h("option", { value: v, selected: v === profitDays }, t)))),
    h("div", { className: "stats" }, stat("Profit on goods", inr(r.profit), "hero"), stat("Sales", inr(r.sales)), stat("Paid for these goods", inr(r.cost)), stat("Profit share", r.sales ? `${Math.round((r.profit * 1000) / r.sales) / 10}%` : "–")),
    h("p", { className: "muted" }, "My store only: delivered and not refunded. Delivery, coupons, wallet and GST are not taken into account."),
    r.missing > 0 && h("p", { className: "note" }, `${r.missing} product${r.missing === 1 ? " has" : "s have"} no buying price yet.${r.unknownSales ? ` Sales of ${inr(r.unknownSales)} are left out of the numbers above.` : ""} Add it under Products, or in the Excel file.`),
    table([["Product", (i) => [h("b", {}, i.name), h("small", {}, i.unit)]], ["Sold", (i) => i.qty, true], ["Sales", (i) => inr(i.sales), true], ["Paid", (i) => i.cost == null ? "Not known" : inr(i.cost), true],
      ["Profit", (i) => i.profit == null ? "" : h("b", { className: i.profit < 0 ? "loss" : "gain" }, `${inr(i.profit)} (${Math.round((i.profit * 100) / i.sales)}%)`), true]], r.items, "Nothing was delivered in this time")].filter(Boolean);
}

/** Refund everything that is left, or only some items. The bill, commission, GST and TCS are corrected by the server. */
function refundDialog(v, draw) {
  const left = v.items.filter((i) => i.qty > i.refundedQty), fee = v.deliveryShare - v.refundedDelivery;
  formDialog(`Refund ${v.storeName}`, [
    ...left.map((i) => ({ name: `item${i.id}`, label: `${i.name} (${i.unit}), ${inr(i.price)} each`, type: "number", value: 0, max: i.qty - i.refundedQty, required: true, help: `How many to refund: 0 to ${i.qty - i.refundedQty}` })),
    ...(fee > 0 ? [{ name: "delivery", label: `Delivery fee ${inr(fee)}`, type: "check", value: false }] : []),
    { name: "reason", label: "Reason (shown to the customer)", required: true },
  ], "Create refund", async (b) => {
    const items = left.map((i) => ({ id: i.id, qty: b[`item${i.id}`] })).filter((i) => i.qty > 0);
    await api.post(`/vendor-orders/${v.id}/refund`, { reason: b.reason, part: { items, delivery: !!b.delivery } });
    toast("Added to Refunds. Now send the money and record it there."); await draw();
  });
}

/** Before dispatch: the order goes on without what the shop does not have. */
function removeDialog(v, draw) {
  formDialog(`Remove items: ${v.storeName}`, [
    ...v.items.map((i) => ({ name: `item${i.id}`, label: `${i.name} (${i.unit}), ${inr(i.price)} each`, type: "number", value: 0, max: i.qty, required: true, help: `How many to remove: 0 to ${i.qty}` })),
    { name: "outOfStock", label: "Out of stock: also set the shop's stock of these to 0", type: "check", value: true },
    { name: "reason", label: "Reason (shown to the customer)", value: "Not available", required: true },
  ], "Remove items", async (b) => {
    const items = v.items.map((i) => ({ id: i.id, qty: b[`item${i.id}`] })).filter((i) => i.qty > 0);
    await api.post(`/vendor-orders/${v.id}/remove-items`, { items, subtotal: v.subtotal, outOfStock: b.outOfStock, reason: b.reason });
    toast("Order updated. For a UPI order the difference is now in Refunds."); await draw();
  });
}

/** Gives an order to a delivery person of Sukoon Mart, or of the shop itself. */
async function riderDialog(v, draw) {
  const people = await api.get(`/riders?vendorId=${v.vendorId}`);
  if (!people.length) throw new Error("Nobody to choose from. Add someone under Delivery people first.");
  formDialog(`Who delivers for ${v.storeName}?`, [{ name: "riderId", label: "Delivery person", type: "select", value: v.rider?.id ?? "", options: [["", "Nobody chosen"], ...people.map((p) => [p.id, `${p.name} (${p.ofShop ? "the shop's own" : "Sukoon Mart"}, ${p.openOrders} open)`])] }],
    "Save", (b) => api.post(`/vendor-orders/${v.id}/rider`, { riderId: b.riderId ? Number(b.riderId) : null }).then(done("Saved. They see it in the app.", draw)));
}

const FAILED = { not_home: "Nobody was at the address", refused: "The customer refused it", address: "The address could not be found", other: "Something else" };
const failedDialog = (v, draw) => formDialog(`${v.storeName}: not delivered`, [
  { name: "problem", label: "What happened?", type: "select", value: "not_home", options: Object.entries(FAILED) },
  { name: "note", label: "Details", help: "Needed when you choose Something else" },
], "Save", (b) => api.post(`/vendor-orders/${v.id}/failed`, b).then(done("Saved. Send it again, or cancel it.", draw)));

/** Everything that happened, with who did it. */
const EVENT = { rider_accepted: "Delivery person accepted", rider_gave_back: "Delivery person gave it back", rider_at_shop: "Delivery person at the shop", arrival_waived: "Allowed without the location check", delivery_failed: "Not delivered" };
const historyDialog = (o, v) => dialog(`${o.code} · ${v.storeName}`, table([["When", (e) => when(e.createdAt)], ["What", (e) => EVENT[e.status] ?? label(e.status)], ["Who", (e) => ({ vendor: "Shop", admin: "Sukoon Mart", rider: "Delivery person", customer: "Customer", system: "By itself" })[e.actor] ?? e.actor], ["Note", (e) => e.note]], v.events ?? [], "Nothing yet"));

/* ---------- orders ---------- */
const NEXT = { placed: "accepted", accepted: "packed", packed: "out_for_delivery", out_for_delivery: "delivered" };
const PAID = { cod: "Cash on delivery", online: "Online", upi: "UPI" }, howPaid = (o) => o.paymentMethod === "cod" ? PAID.cod : `${PAID[o.paymentMethod]} ${o.paymentStatus}`;
const mapLink = (a) => h("a", { href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a.lat != null ? `${a.lat},${a.lng}` : `${a.line1}, ${a.city} ${a.pincode}`)}`, target: "_blank", rel: "noopener" }, "Open in Maps");
const PROBLEM = { missing: "Something is missing", wrong: "Wrong product", damaged: "Damaged or spoiled", expired: "Past its use-by date", late: "Late or not delivered", payment: "Problem with the payment", other: "Something else" };
const reason = (title, yes, fn) => formDialog(title, [{ name: "reason", label: "Reason", required: true }], yes, fn);
const orders = list({
  title: "Orders", path: "/orders", search: "Order no. or full mobile", statuses: ["late", "failed", "awaiting_payment", "placed", "accepted", "packed", "out_for_delivery", "delivered", "cancelled", "refunded"],
  render: (rows, draw) => rows.length ? h("div", {}, rows.map((o) => h("article", { className: "order" },
    h("header", {}, h("div", {}, h("b", {}, o.code), " ", pill(o.status), h("div", { className: "muted" }, `${when(o.createdAt)} · ${o.address.recipient}, ${o.address.phone}`), h("div", { className: "muted" }, `${o.address.line1}, ${o.address.landmark ? o.address.landmark + ", " : ""}${o.address.city} ${o.address.pincode} `, o.address.line1 && mapLink(o.address)), o.buyerGstin && h("div", { className: "muted" }, `GST bill for ${o.buyerName}, ${o.buyerGstin}`), o.slotStart && h("div", {}, h("b", {}, `Deliver ${when(o.slotStart)} to ${new Date(o.slotEnd).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`)), o.note && h("div", {}, `Note: ${o.note}`)),
      h("div", {}, h("b", {}, inr(o.total)), " ", pill(o.paymentStatus, howPaid(o)), h("div", { className: "muted" }, `Items ${inr(o.subtotal)} + delivery ${inr(o.deliveryFee)}${o.discount ? ` − coupon ${o.couponCode} ${inr(o.discount)}` : ""}${o.wallet ? ` − wallet ${inr(o.wallet)}` : ""}`),
        o.vendorOrders.some((v) => ["out_for_delivery", "delivered"].includes(v.status) || v.bills.length) && button("Bill PDF", async () => openFile((await api.post(`/orders/${o.id}/invoice`)).path)))),
    o.vendorOrders.map((v) => h("section", { className: "part" },
      h("div", {}, h("b", {}, v.storeName), " ", pill(v.status), v.deliveryProblem && [" ", pill("late", "Not delivered"), h("div", { className: "error" }, `${FAILED[v.deliveryProblem]}${v.failedDeliveries > 1 ? ` · ${v.failedDeliveries} times` : ""}. Call the customer, then send it again or cancel it.`)], v.status === "placed" && v.ringAt && h("div", { className: "muted" }, `The shop is closed. It is told when it opens, ${when(v.ringAt)}`), v.status === "placed" && v.lateAt && [" ", pill("late", "Not accepted yet"), h("div", { className: "muted" }, `Call the shop: ${v.storePhone}${v.acceptBy ? ` · cancels by itself at ${when(v.acceptBy)}` : ""}`)], h("ul", {}, v.items.map((i) => h("li", {}, `${i.name} (${i.unit}) × ${i.qty} = ${inr(i.lineTotal)}${i.refundedQty ? ` · ${i.refundedQty} refunded` : ""}`))), v.removals?.length > 0 && h("div", { className: "muted" }, `Removed: ${v.removals.map((m) => `${m.qty} × ${m.name}`).join(", ")}`), v.status === "out_for_delivery" && v.deliveryCode && h("div", { className: "muted" }, `Delivery code: ${v.deliveryCode}${v.deliveryCodeTries ? ` · ${v.deliveryCodeTries} wrong ${v.deliveryCodeTries === 1 ? "try" : "tries"}` : ""}`), v.rider && h("div", { className: "muted" }, `Delivery: ${v.rider.name}, ${v.rider.phone} `, v.rider.place && h("a", { href: `https://www.google.com/maps?q=${v.rider.place.lat},${v.rider.place.lng}`, target: "_blank", rel: "noopener" }, `Where they were at ${new Date(v.rider.place.seenAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`)), v.returns?.map((x) => h("div", { className: "muted" }, `${x.kind === "replace" ? "Replacement" : "Return"} (${label(x.status)}): ${x.items}`)), v.cancelReason && h("div", { className: "muted" }, `Reason: ${v.cancelReason}`), v.complaints?.map((c) => h("div", { className: c.status === "open" ? "error" : "muted" }, `Problem (${label(c.status).toLowerCase()}): ${PROBLEM[c.kind]}. ${c.detail}`)), v.bills.length > 0 && h("div", { className: "muted" }, `Bills: ${v.bills.join(", ")}`)),
      h("div", {}, h("div", { className: "muted" }, `Commission ${pct(v.commissionBps)}: ${inr(v.commission)}${v.commissionGst ? ` + GST ${inr(v.commissionGst)}` : ""} · Vendor earns ${inr(v.vendorEarning)}`), actions(
        may("orders") && NEXT[v.status] && button(`Mark ${label(NEXT[v.status]).toLowerCase()}`, () => api.post(`/vendor-orders/${v.id}/status`, { status: NEXT[v.status] }).then(done("Order updated", draw))),
        button("History", () => historyDialog(o, v)),
        may() && v.rider && !v.atShopAt && ["accepted", "packed"].includes(v.status) && button("Allow without location", () => formDialog("Allow without the location check", [{ name: "reason", label: "Why?", required: true, help: "For a delivery person who is at the shop but whose GPS does not work. Call the shop first. They then see their pickup code. This is written in the order's history." }], "Allow", (b) => api.post(`/vendor-orders/${v.id}/waive-arrival`, b).then(done("Allowed", draw)))),
        v.pickupPhoto && button("Pickup photo", async () => { const url = await api.blobUrl(`/vendor-orders/${v.id}/pickup-photo`); dialog(`${o.code} · ${v.storeName}`, h("img", { src: url, className: "shot", alt: "Photo of the goods from the delivery person" })).addEventListener("close", () => URL.revokeObjectURL(url)); }),
        may("orders") && v.status === "out_for_delivery" && button("Not delivered", () => failedDialog(v, draw)),
        may("orders") && ["accepted", "packed", "out_for_delivery"].includes(v.status) && button(v.rider ? "Change delivery person" : "Delivery person", () => riderDialog(v, draw)),
        may("orders") && (NEXT[v.status] || v.status === "awaiting_payment") && button("Cancel", () => reason(v.status === "awaiting_payment" ? "Cancel the whole order" : `Cancel ${v.storeName} part`, "Cancel order", (b) => api.post(`/vendor-orders/${v.id}/cancel`, b).then(done("Order cancelled", draw))), "small danger"),
        may("orders") && ["placed", "accepted", "packed"].includes(v.status) && !v.failedDeliveries && button("Remove item", () => removeDialog(v, draw)),
        may("accounts") && v.status === "delivered" && button("Refund", () => refundDialog(v, draw), "small danger")))))))) : h("div", { className: "scroll empty" }, "No orders found"),
});

/* ---------- payments & refunds ---------- */
const payments = list({
  title: "Payments", path: "/payments", statuses: ["submitted", "verified", "rejected"],
  render: (rows, draw) => table([
    ["Order", (p) => [h("b", {}, p.orderCode), h("small", {}, when(p.createdAt))]], ["Customer", (p) => [p.name || "No name", h("small", {}, p.phone)]],
    ["UTR / payment ID", (p) => p.utr], ["Status", (p) => [pill(p.status), p.note && h("small", {}, p.note)]], ["Amount", (p) => inr(p.amount), true],
    ["", (p) => actions(p.hasScreenshot ? button("Screenshot", async () => { const url = await api.blobUrl(`/payments/${p.id}/screenshot`); dialog(`${p.orderCode} · ${inr(p.amount)} · UTR ${p.utr}`, h("img", { src: url, className: "shot", alt: "Payment screenshot" })).addEventListener("close", () => URL.revokeObjectURL(url)); }) : h("small", { className: "muted" }, "No screenshot"),
      p.status === "submitted" && button("Approve", () => confirmDialog("Approve payment?", `Check that ${inr(p.amount)} with UTR ${p.utr} has reached your bank account. The order goes to the shop straight away.`, "Money received", () => api.post(`/payments/${p.id}/review`, { approve: true }).then(done("Payment verified", draw))), "small primary"),
      p.status === "submitted" && button("Reject", () => formDialog("Reject payment", [{ name: "note", label: "Reason (shown to the customer)", required: true }], "Reject", (b) => api.post(`/payments/${p.id}/review`, { approve: false, ...b }).then(done("Payment rejected", draw))), "small danger"))],
  ], rows, "No payments to show"),
});
const refunds = list({
  title: "Refunds", path: "/refunds", statuses: ["pending", "processed", "dismissed"],
  render: (rows, draw) => table([
    ["Order", (r) => [h("b", {}, r.orderCode), h("small", {}, `${r.storeName} · ${howPaid(r)}`)]], ["Customer", (r) => [r.name || "No name", h("small", {}, r.phone), r.paymentMethod !== "online" && r.status === "pending" && h("small", { className: r.refundUpi ? "" : "error" }, r.refundUpi ? `UPI ${r.refundUpi}` : "No UPI ID yet. The app asks for it; you can also call.")]],
    ["Reason", (r) => [r.reason, r.detail && h("small", {}, r.detail)]], ["Status", (r) => [pill(r.status), r.reference && h("small", {}, r.reference)]], ["Amount", (r) => inr(r.amount), true],
    ["", (r) => r.status === "pending" && actions(r.paymentMethod === "online" && button("Refund online", () => confirmDialog(`Refund ${inr(r.amount)}?`, "Razorpay sends the money back to the card, bank or UPI ID the customer paid with. This cannot be undone.", "Refund now", () => api.post(`/refunds/${r.id}/online`).then(done("Refund sent through Razorpay", draw))), "small primary"), ["processed", "dismissed"].map((s) => button(s === "processed" ? "Mark refunded" : "Dismiss", () => formDialog(s === "processed" ? `Record refund of ${inr(r.amount)}` : "Dismiss refund", [{ name: "reference", label: s === "processed" ? "UTR / reference" : "Reason", required: true, help: s === "processed" ? `Send the money${r.refundUpi ? ` to ${r.refundUpi}` : ""} from your UPI app first, then record it here.` : "" }], "Save", (b) => api.post(`/refunds/${r.id}/resolve`, { status: s, ...b }).then(done("Refund updated", draw))))))],
  ], rows, "No refunds"),
});

/* ---------- problems customers report ---------- */
const problems = list({
  title: "Problems", path: "/problems", statuses: ["open", "solved", "declined"],
  render: (rows, draw) => {
    const close = (c, status, title, value) => () => formDialog(`${title}: ${c.orderCode}`, [{ name: "reply", label: "Answer to the customer", type: "textarea", value, required: true, help: status === "solved" ? "If money goes back, first press Refund on the order." : "Say why. The customer reads this in the app." }], "Send answer", (b) => api.post(`/problems/${c.id}/close`, { status, ...b }).then(done("Answer sent", draw)));
    return table([
      ["Order", (c) => [h("b", {}, c.orderCode), h("small", {}, when(c.createdAt)), h("small", {}, label(c.orderStatus))]], ["Customer", (c) => [c.name || "No name", h("small", {}, c.phone)]], ["Shop", (c) => [c.storeName, h("small", {}, c.storePhone)]],
      ["Problem", (c) => [h("b", {}, PROBLEM[c.kind]), h("small", {}, c.detail)]], ["Status", (c) => [pill(c.status, c.status === "open" ? "To answer" : undefined), c.reply && h("small", {}, c.reply)]],
      ["", (c) => actions(c.hasPhoto && button("Photo", async () => { const url = await api.blobUrl(`/problems/${c.id}/photo`); dialog(`${c.orderCode} · ${PROBLEM[c.kind]}`, h("img", { src: url, className: "shot", alt: "Photo from the customer" })).addEventListener("close", () => URL.revokeObjectURL(url)); }),
        c.status === "open" && button("Solved", close(c, "solved", "Solved", ""), "small primary"), c.status === "open" && button("Decline", close(c, "declined", "Decline", ""), "small danger"))],
    ], rows, "No problems reported");
  },
});

/* ---------- returns ---------- */
const returns = list({
  title: "Returns", path: "/returns", statuses: ["requested", "approved", "collected", "done", "declined", "withdrawn"],
  render: (rows, draw) => {
    const go = (r, path, msg) => () => api.post(`/returns/${r.id}/${path}`).then(done(msg, draw));
    return table([
      ["Order", (r) => [h("b", {}, r.orderCode), h("small", {}, when(r.createdAt))]], ["Customer", (r) => [r.name || "No name", h("small", {}, r.phone)]], ["Shop", (r) => [r.storeName, h("small", {}, r.storePhone)]],
      ["What", (r) => [h("b", {}, r.kind === "replace" ? "Wants a new one" : "Wants money back"), h("small", {}, r.items), h("small", {}, r.detail)]],
      ["Status", (r) => [pill({ requested: "pending", approved: "submitted", collected: "submitted", done: "solved", declined: "declined", withdrawn: "" }[r.status], label(r.status)), r.reply && h("small", {}, r.reply)]],
      ["", (r) => actions(r.hasPhoto && button("Photo", async () => { const url = await api.blobUrl(`/returns/${r.id}/photo`); dialog(r.orderCode, h("img", { src: url, className: "shot", alt: "Photo from the customer" })).addEventListener("close", () => URL.revokeObjectURL(url)); }),
        may("orders") && r.status === "requested" && button("Approve", go(r, "approve", "Approved. The shop collects it."), "small primary"),
        may("orders") && r.status === "approved" && button("Collected", go(r, "collect", "Saved"), "small primary"),
        may("orders") && r.status === "collected" && r.kind === "replace" && button("New one given", go(r, "replace", "Finished"), "small primary"),
        may("accounts") && r.status === "collected" && r.kind === "return" && button("Create refund", () => confirmDialog("Give the money back?", `For ${r.items}. The refund is then waiting under Refunds.`, "Create refund", go(r, "refund", "Added to Refunds. Now send the money there.")), "small primary"),
        ["requested", "approved", "collected"].includes(r.status) && button("Decline", () => formDialog(`Decline: ${r.orderCode}`, [{ name: "reply", label: "Reason (shown to the customer)", required: true }], "Decline", (b) => api.post(`/returns/${r.id}/decline`, b).then(done("Answer sent", draw))), "small danger"))],
    ], rows, "No returns. Customers can ask for one when you fill in Days to return under Settings.");
  },
});

/* ---------- delivery people ---------- */
async function riders(reload) {
  const rows = await api.get("/riders");
  return [head("Delivery people", may() && button("Add person", () => formDialog("Add delivery person", [{ name: "name", label: "Name (customers see it)", required: true }, { name: "phone", label: "Mobile number", required: true, help: "They first sign up in the Sukoon Mart app with this number. Deliveries then appear in their app." }], "Add", (b) => api.post("/riders", b).then(done("Added", reload))), "primary")),
    h("p", { className: "muted" }, "These people work for you and can deliver for every shop. Shops add their own people in the app. Choose who delivers under Orders. Cash that your people collect on delivery is money you hold, so the shop's share is added to what you owe it. Set what a person earns per delivery, and write down here when you pay it out."),
    table([["Name", (r) => [h("b", {}, r.name), h("small", {}, r.phone)]], ["Status", (r) => pill(r.isActive ? "active" : "blocked", r.isActive ? "Active" : "Switched off")], ["Open orders", (r) => r.openOrders, true], ["Delivered", (r) => r.delivered, true], ["Cash with them", (r) => inr(r.cash), true], ["Earns per delivery", (r) => r.payPerDelivery ? inr(r.payPerDelivery) : "Not set", true], ["To pay out", (r) => inr(r.payDue), true],
      ["", (r) => actions(may("accounts") && r.cash > 0 && button("Cash received", () => formDialog(`Cash from ${r.name}`, [{ name: "amount", label: "Amount (₹)", type: "money", value: r.cash, required: true }], "Save", (b) => api.post(`/riders/${r.id}/cash`, b).then(done("Saved", reload))), "small primary"),
        may("accounts") && r.payDue > 0 && button("Pay out", () => formDialog(`Pay ${r.name}`, [{ name: "amount", label: "Amount (₹)", type: "money", value: r.payDue, required: true }, { name: "note", label: "UTR / reference", required: true, help: "Send the money first, then record it here." }], "Save", (b) => api.post(`/riders/${r.id}/pay`, b).then(done("Saved", reload)))),
        may() && button("Pay per delivery", () => formDialog(`${r.name}: pay per delivery`, [{ name: "payPerDelivery", label: "Amount (₹)", type: "money", value: r.payPerDelivery, required: true, help: "For deliveries from now on. Enter 0 for someone with a salary." }], "Save", (b) => api.post(`/riders/${r.id}/rate`, b).then(done("Saved", reload)))),
        may() && button(r.isActive ? "Switch off" : "Switch on", () => api.post(`/riders/${r.id}/active`, { isActive: !r.isActive }).then(done("Saved", reload))))]], rows, "Nobody yet")];
}

/* ---------- reviews ---------- */
const reviews = list({
  title: "Reviews", path: "/reviews", search: "Product or shop", statuses: ["shown", "hidden"],
  render: (rows, draw) => table([["Product", (r) => [h("b", {}, r.product), h("small", {}, r.storeName)]], ["Customer", (r) => [r.name || "No name", h("small", {}, r.phone)]], ["Review", (r) => [h("b", {}, `${r.rating} of 5`), r.body && h("small", {}, r.body)]], ["When", (r) => when(r.updatedAt)], ["Status", (r) => pill(r.isHidden ? "hidden" : "active", r.isHidden ? "Hidden" : "Shown")],
    ["", (r) => actions(button(r.isHidden ? "Show" : "Hide", () => api.post(`/reviews/${r.id}/hide`, { hidden: !r.isHidden }).then(done("Saved", draw))))]], rows, "No reviews yet"),
});

/* ---------- vendors ---------- */
/** One box for a place, because that is what Google Maps copies. */
const placeField = (r, help) => ({ name: "place", label: "Location", value: r.lat == null ? "" : `${r.lat}, ${r.lng}`, placeholder: "26.1209, 85.3647", help: `${help} In Google Maps, press and hold the place (right-click on a computer), copy the two numbers and paste them here.` });
function withPlace({ place, ...b }) {
  if (!place.trim()) return { ...b, lat: null, lng: null };
  const m = place.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/), lat = Number(m?.[1]), lng = Number(m?.[2]);
  if (!m || lat < 6 || lat > 38 || lng < 68 || lng > 98) throw new Error("This location is not in India. Paste two numbers like 26.1209, 85.3647");
  return { ...b, lat, lng };
}
async function editVendor(v, draw) {
  const state = await stateField(v.stateCode, "From the GSTIN or pincode");
  formDialog(`Edit ${v.storeName}`, [
    { name: "storeName", label: "Shop name", value: v.storeName, required: true }, { name: "address", label: "Store address", value: v.address, required: true }, { name: "pincode", label: "Pincode", value: v.pincode, required: true },
    { name: "gstin", label: "GSTIN", value: v.gstin, help: "We check that the number is well-formed. Look up the name and status at services.gst.gov.in > Search Taxpayer." },
    { name: "gstScheme", label: "GST scheme", type: "select", value: v.gstScheme, options: [["regular", "Regular (charges GST)"], ["composition", "Composition (does not charge GST)"]], help: "Only matters with a GSTIN." },
    { name: "einvoice", label: "This shop must e-invoice (turnover above the government limit)", type: "check", value: !!v.einvoiceFrom },
    { name: "gstEnrolment", label: "GST enrolment number", value: v.gstEnrolment, help: "Only for a shop without a GSTIN. The shop gets it on the GST portal with its PAN." }, state,
    { name: "fssai", label: "FSSAI number", value: v.fssai, help: "14 digits. Needed to sell food, and shown to customers. Look it up at foscos.fssai.gov.in." },
    placeField(v, v.isPlatformStore ? "The distance to customers is measured from here. If empty, the middle of its pincode is used." : `The shop delivers up to ${v.reachKm} km from here. If empty, the middle of its pincode is used.`),
    { name: "commissionBps", label: "Commission %", type: "percent", value: v.commissionBps, help: "Leave empty to use the global rate. Applies to new orders only." },
  ], "Save", (b) => api.put(`/vendors/${v.id}`, withPlace(b)).then(done("Vendor saved", draw)));
}
async function ledger(v) {
  const r = await api.get(`/vendors/${v.id}/ledger`);
  dialog(`${v.storeName} ledger (latest 50)`, table([["When", (l) => when(l.createdAt)], ["Entry", (l) => [label(l.type), h("small", {}, [l.orderCode, l.note].filter(Boolean).join(" · "))]], ["Amount", (l) => inr(l.amount), true]], r.items));
}
const vendors = list({
  title: "Vendors", path: "/vendors", search: "Shop name or mobile", statuses: ["pending", "approved", "rejected", "suspended"],
  render: (rows, draw) => {
    const set = (v, status, title, needNote) => () => needNote ? formDialog(title, [{ name: "note", label: "Reason (shown to the vendor)", required: true }], title, (b) => api.post(`/vendors/${v.id}/status`, { status, ...b }).then(done("Vendor updated", draw))) : api.post(`/vendors/${v.id}/status`, { status }).then(done("Vendor approved", draw));
    return table([
      ["Shop", (v) => [h("b", {}, v.storeName), v.isPlatformStore && [" ", pill("open", "My store")], h("small", {}, `${v.ownerName} · ${v.phone}`), h("small", {}, `${v.address}, ${v.pincode}`), v.gstin && h("small", {}, `GSTIN ${v.gstin}${v.gstScheme === "composition" ? " (composition)" : ""}`), v.gstEnrolment && h("small", {}, `GST enrolment ${v.gstEnrolment}`), v.fssai ? h("small", {}, `FSSAI ${v.fssai}`) : v.sellsFood && h("small", { className: "error" }, "Sells food without an FSSAI number"), v.payoutUpi && h("small", {}, `UPI ${v.payoutUpi}`), v.bankAccount && h("small", {}, `Bank ${v.bankAccount}, ${v.bankIfsc}, ${v.bankHolder}`)]],
      ["Status", (v) => [pill(v.status), v.statusNote && h("small", {}, v.statusNote), h("small", {}, `${v.products} products`)]],
      ["Delivers", (v) => [v.isPlatformStore ? "My store" : `Up to ${v.reachKm} km`, h("small", {}, v.areaCount ? `${v.areaCount} pincode${v.areaCount === 1 ? "" : "s"}: ${v.areas.slice(0, 5).map((a) => `${a.name} ${a.pincode}`).join(", ")}${v.areaCount > 5 ? "…" : ""}` : "No areas"),
        v.lat == null && h("small", {}, "Measured from the middle of its pincode. Add the exact location under Edit."), v.rangeId && h("small", {}, `Long distance${v.rangeFee ? `: ${inr(v.rangeFee)} a month` : ", free"}`),
        v.otherStateAreas > 0 && h("small", {}, `${v.otherStateAreas} area${v.otherStateAreas === 1 ? " is" : "s are"} in another state than your store's address. That needs a regular GSTIN.`)]],
      ["Commission", (v) => v.commissionBps == null ? "Global" : pct(v.commissionBps)], ["Sales", (v) => inr(v.sales), true], ["My commission", (v) => inr(v.commission), true], ["Earnings", (v) => inr(v.earnings), true],
      ["Balance", (v) => [inr(Math.abs(v.balance)), v.balance !== 0 && h("small", {}, v.balance > 0 ? "you owe" : "owes you")], true],
      ["", (v) => actions(
        may() && v.status !== "approved" && button("Approve", set(v, "approved"), "small primary"), may() && v.status === "pending" && button("Reject", set(v, "rejected", "Reject vendor", true), "small danger"),
        may() && button("Edit", () => editVendor(v, draw)), button("Ledger", () => ledger(v)),
        v.balance !== 0 && button("Settle", () => formDialog(v.balance > 0 ? `Record payout to ${v.storeName}` : `Record payment from ${v.storeName}`, [{ name: "amount", label: "Amount (₹)", type: "money", value: Math.abs(v.balance), required: true }, { name: "note", label: "UTR / reference", required: true, help: `Move the money first, then record it here.${v.balance > 0 ? ` ${v.bankAccount ? `Account ${v.bankAccount}, IFSC ${v.bankIfsc}, ${v.bankHolder}.` : ""}${v.payoutUpi ? ` UPI ${v.payoutUpi}.` : ""}${v.bankAccount || v.payoutUpi ? "" : " The shop has not filled in where to send money."}` : ""}` }], "Save", (b) => api.post(`/vendors/${v.id}/settle`, b).then(done("Settlement recorded", draw)))),
        may() && v.status === "approved" && !v.isPlatformStore && button("Suspend", set(v, "suspended", "Suspend vendor", true), "small danger"))],
    ], rows, "No vendors found");
  },
});

/* ---------- long distance ---------- */
const ranges = list({
  title: "Long distance", path: "/ranges", statuses: ["pending", "offered", "active", "rejected", "withdrawn", "ended"],
  render: (rows, draw) => {
    const ask = (r, title, path) => () => formDialog(title, [{ name: "note", label: "Reason (shown to the shop)", required: true }], title, (b) => api.post(`/ranges/${r.id}/${path}`, b).then(done("Saved", draw)));
    const approve = (r) => () => formDialog(`Long distance for ${r.storeName}`, [
      { name: "km", label: "Deliver up to (km)", type: "number", value: r.km, required: true },
      { name: "monthlyFee", label: "Charge per month (₹)", type: "money", value: r.status === "offered" ? r.monthlyFee : null, required: true, help: "Taken from the shop's balance on the day it agrees and then every month. GST is added if you have a GSTIN. Enter 0 for free." },
    ], r.status === "offered" ? "Change offer" : "Approve", (b) => api.post(`/ranges/${r.id}/approve`, b).then(done(b.monthlyFee ? "Sent to the shop. It starts when they agree to the charge." : "Approved. It works from now.", draw)));
    return table([
      ["Shop", (r) => [h("b", {}, r.storeName), h("small", {}, r.phone), h("small", {}, `${r.address}, ${r.pincode}`), r.lat != null && h("small", {}, h("a", { href: `https://www.google.com/maps?q=${r.lat},${r.lng}`, target: "_blank", rel: "noopener" }, "Open in Maps"))]],
      ["Distance", (r) => [h("b", {}, `${r.km} km`), r.reason && h("small", {}, r.reason)]],
      ["Status", (r) => [pill(r.status, { offered: "Waiting for the shop to agree" }[r.status]), r.note && h("small", {}, r.note)]],
      ["Asked", (r) => when(r.createdAt)], ["Per month", (r) => ["pending", "rejected"].includes(r.status) ? "" : r.monthlyFee ? inr(r.monthlyFee) : "Free", true],
      ["", (r) => actions(
        r.status === "pending" && button("Approve", approve(r), "small primary"), r.status === "offered" && button("Change offer", approve(r)),
        ["pending", "offered"].includes(r.status) && button("Reject", ask(r, "Reject request", "reject"), "small danger"),
        r.status === "active" && button("Stop", ask(r, "Stop long distance", "stop"), "small danger"))],
    ], rows, "No requests");
  },
});

/* ---------- catalogue ---------- */
const products = list({
  title: "Products", path: "/products", search: "Product or shop",
  render: (rows, draw) => table([
    ["", (p) => p.imageUrl && h("img", { src: p.imageUrl, alt: "" })], ["Product", (p) => [h("b", {}, p.name), h("small", {}, `${[p.brand, p.color, p.unit, p.categoryName].filter(Boolean).join(" · ")} · #${p.id}`)]], ["Shop", (p) => p.storeName],
    ["Status", (p) => p.isBlocked ? pill("blocked") : p.expiresOn && p.expiresOn < new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10) ? pill("hidden", "Expired") : p.isActive ? pill("active") : pill("hidden")], ["Price", (p) => [inr(p.price), p.price < p.mrp && h("small", {}, `MRP ${inr(p.mrp)}`)], true], ["Profit each", (p) => p.costPrice === undefined ? "" : p.costPrice === null ? h("small", {}, "No buying price") : [h("b", { className: p.price < p.costPrice ? "loss" : "gain" }, inr(p.price - p.costPrice)), h("small", {}, `Paid ${inr(p.costPrice)}`)], true], ["GST", (p) => p.gstBps == null ? "Not set" : [pct(p.gstBps), h("small", {}, p.hsn && `HSN ${p.hsn}`)], true], ["Stock", (p) => [p.stock, p.maxPerCustomer && h("small", {}, `${p.maxPerCustomer} per customer a day`)], true],
    ["", (p) => actions(
      button("Edit", async () => { const cats = await api.get("/categories"), { gstRates } = await api.get("/settings"); formDialog(`Edit ${p.name}`, [
        { name: "name", label: "Name", value: p.name, required: true }, { name: "categoryId", label: "Category", type: "select", numeric: true, value: p.categoryId, options: cats.map((c) => [c.id, c.name]) }, { name: "unit", label: "Unit / size", value: p.unit, required: true }, { name: "color", label: "Colour", value: p.color }, { name: "brand", label: "Brand", value: p.brand, help: "Name, category, brand, description and GST are changed on all sizes of this product." },
        { name: "mrp", label: "MRP (₹)", type: "money", value: p.mrp, required: true }, { name: "price", label: "Selling price (₹)", type: "money", value: p.price, required: true },
        ...(p.costPrice === undefined ? [] : [{ name: "costPrice", label: "Buying price (₹)", type: "money", value: p.costPrice, help: "What you pay for one. Customers never see it; it shows your profit." }]),
        { name: "stock", label: "Stock", type: "number", value: p.stock, required: true }, { name: "maxPerCustomer", label: "Limit per customer and day", type: "number", value: p.maxPerCustomer, max: 50, help: "For offers. Leave empty for no limit." },
        { name: "hsn", label: "HSN code", value: p.hsn, help: "4, 6 or 8 digits" }, { name: "gstBps", label: "GST rate (the price includes it)", type: "select", value: p.gstBps ?? "", options: [["", "Not set"], ...[...new Set([...gstRates, ...(p.gstBps == null ? [] : [p.gstBps])])].map((r) => [r, pct(r)])] },
        { name: "description", label: "Description", type: "textarea", value: p.description },
        { name: "manufacturer", label: "Maker, packer or importer, with address", type: "textarea", value: p.manufacturer, help: "From the pack. Shown to customers." }, { name: "originCountry", label: "Country of origin", value: p.originCountry }, { name: "shelfLife", label: "Best before", value: p.shelfLife, placeholder: "6 months from packing" },
        { name: "expiresOn", label: "Use-by date of the stock", type: "date", value: p.expiresOn, help: "Optional. After this day the product cannot be bought." }, { name: "foodType", label: "Veg or non-veg", type: "select", value: p.foodType, options: [["", "Not food"], ["veg", "Veg"], ["nonveg", "Non-veg"]] }, { name: "imageUrl", label: "Image", type: "image", value: p.imageUrl }, { name: "isActive", label: "Visible to customers", type: "check", value: p.isActive },
      ], "Save", (b) => api.put(`/products/${p.id}`, { ...b, gstBps: b.gstBps === "" ? null : Number(b.gstBps) }).then(done("Product saved", draw))); }),
      button(p.isBlocked ? "Unblock" : "Block", () => api.post(`/products/${p.id}/block`, { blocked: !p.isBlocked }).then(done(p.isBlocked ? "Product unblocked" : "Product blocked", draw))),
      button("Delete", () => confirmDialog("Delete product?", `${p.name} will be removed from ${p.storeName}. Past orders are kept.`, "Delete", () => api.del(`/products/${p.id}`).then(done("Product deleted", draw))), "small danger"))],
  ], rows, "No products found"),
});
const simple = ({ title, path, one, fields, columns, intro, send = (b) => b, name = (r) => r.name }) => async (reload) => {
  const rows = await api.get(path);
  const edit = async (r) => formDialog(r ? `Edit ${name(r)}` : `Add ${one}`, await fields(r ?? {}), "Save", async (x) => { const b = send(x); return (r ? api.put(`${path}/${r.id}`, b) : api.post(path, b)).then(done("Saved", reload)); });
  return [head(title, button(`Add ${one}`, () => edit(), "primary")), intro ? h("p", { className: "muted" }, intro) : "", table([...columns, ["", (r) => actions(button("Edit", () => edit(r)),
    button("Delete", () => confirmDialog(`Delete ${name(r)}?`, "This cannot be undone.", "Delete", () => api.del(`${path}/${r.id}`).then(done("Deleted", reload))), "small danger"))]], rows, `No ${title.toLowerCase()} yet`)];
};
const active = { name: "isActive", label: "Active", type: "check" };
const categories = simple({
  title: "Categories", path: "/categories", one: "category",
  fields: (c) => [{ name: "name", label: "Name", value: c.name, required: true }, { name: "imageUrl", label: "Image", type: "image", value: c.imageUrl }, { name: "sortOrder", label: "Position", type: "number", value: c.sortOrder ?? 0, required: true, help: "Lower numbers come first" }, { name: "isFood", label: "Food or drink: shops need an FSSAI number to sell here", type: "check", value: c.isFood ?? true }, { name: "isReturnable", label: "Customers may return these products (if returns are allowed under Settings)", type: "check", value: c.isReturnable ?? false }, { ...active, value: c.isActive ?? true }],
  columns: [["", (c) => c.imageUrl && h("img", { src: c.imageUrl, alt: "" })], ["Category", (c) => [h("b", {}, c.name), c.isFood && h("small", {}, "Food")]], ["Status", (c) => pill(c.isActive ? "active" : "hidden")], ["Products", (c) => c.products, true], ["Position", (c) => c.sortOrder, true]],
});
const areas = simple({
  title: "Delivery areas", path: "/areas", one: "area", send: withPlace,
  intro: "You don't have to add areas: a pincode opens by itself when a shop is near enough, with the prices from Settings. Add one here to give it other prices, or to switch it off (untick Active).",
  fields: async (a) => [{ name: "name", label: "Area name", value: a.name, required: true }, { name: "city", label: "City", value: a.city, required: true }, { name: "pincode", label: "Pincode", value: a.pincode, required: true }, await stateField(a.stateCode, "From the pincode"), placeField(a, "Optional. If empty, the middle of the pincode is used."), { name: "deliveryFee", label: "Delivery fee (₹)", type: "money", value: a.deliveryFee ?? 2500, required: true },
    { name: "freeAbove", label: "Free delivery above (₹)", type: "money", value: a.freeAbove, help: "Leave empty to always charge" }, { name: "minOrder", label: "Minimum order (₹)", type: "money", value: a.minOrder ?? 0, required: true }, { name: "etaMinutes", label: "Delivery time (minutes)", type: "number", value: a.etaMinutes ?? 20, required: true }, { ...active, value: a.isActive ?? true }],
  columns: [["Area", (a) => [h("b", {}, a.name), h("small", {}, `${a.city} ${a.pincode}`)]], ["Status", (a) => pill(a.isActive ? "active" : "hidden")], ["Shops", (a) => a.vendors, true], ["Fee", (a) => inr(a.deliveryFee), true], ["Free above", (a) => a.freeAbove == null ? "Never" : inr(a.freeAbove), true], ["Min order", (a) => inr(a.minOrder), true], ["Time", (a) => `${a.etaMinutes} min`, true]],
});

const dates = (r) => [{ name: "startsOn", label: "First day", type: "date", value: r.startsOn, help: "Leave empty to start now" }, { name: "endsOn", label: "Last day", type: "date", value: r.endsOn, help: "Leave empty for no end" }];
const day = (d) => new Date(`${d}T00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const period = (r) => [r.startsOn && `from ${day(r.startsOn)}`, r.endsOn && `until ${day(r.endsOn)}`].filter(Boolean).join(" ") || "Always";
const coupons = simple({
  title: "Coupons", path: "/coupons", one: "coupon", name: (c) => c.code,
  intro: "You pay for the discount: shops still earn their full price. A used coupon cannot be deleted; untick Active instead.",
  fields: (c) => [{ name: "code", label: "Code", value: c.code, required: true, placeholder: "WELCOME50" }, { name: "title", label: "Text for customers", value: c.title, placeholder: "₹50 off your first order" },
    { name: "kind", label: "Discount", type: "select", value: c.kind ?? "flat", options: [["flat", "A fixed amount (₹)"], ["percent", "A percentage (%)"]] }, { name: "value", label: "How much (₹ or %)", type: "money", value: c.value, required: true, help: "Never more than 90% of the items" },
    { name: "maxDiscount", label: "At most (₹)", type: "money", value: c.maxDiscount, help: "Important with a percentage. Leave empty for no limit." }, { name: "minSubtotal", label: "Only when the items cost at least (₹)", type: "money", value: c.minSubtotal ?? 0, required: true }, ...dates(c),
    { name: "totalLimit", label: "How many orders may use it in total", type: "number", value: c.totalLimit, help: "Leave empty for no limit" }, { name: "perUserLimit", label: "How often one customer may use it", type: "number", value: c.id ? c.perUserLimit : 1, help: "Leave empty for no limit" },
    { name: "firstOrderOnly", label: "Only for a customer's first order", type: "check", value: c.firstOrderOnly }, { name: "isListed", label: "Show it in the cart. Without this, customers must know the code.", type: "check", value: c.isListed ?? true }, { ...active, value: c.isActive ?? true }],
  columns: [["Coupon", (c) => [h("b", {}, c.code), h("small", {}, c.title)]], ["Discount", (c) => [c.kind === "flat" ? inr(c.value) : pct(c.value), h("small", {}, [c.maxDiscount && `at most ${inr(c.maxDiscount)}`, c.minSubtotal > 0 && `from ${inr(c.minSubtotal)}`, c.firstOrderOnly && "first order"].filter(Boolean).join(", "))]],
    ["When", period], ["Status", (c) => pill(c.isActive ? "active" : "hidden")], ["Used", (c) => c.totalLimit ? `${c.used} of ${c.totalLimit}` : c.used, true], ["Cost you", (c) => inr(c.cost), true]],
});
const banners = simple({
  title: "Banners", path: "/banners", one: "banner", name: (b) => b.title, intro: "Pictures at the top of the app's home page. Wide pictures work best, for example 1200 × 500.",
  fields: async (b) => [{ name: "title", label: "Title (read aloud to blind customers)", value: b.title, required: true }, { name: "imageUrl", label: "Picture", type: "image", value: b.imageUrl },
    { name: "opens", label: "Opens when pressed", type: "select", value: b.linkType === "category" ? `category:${b.linkValue}` : b.linkType ?? "none", options: [["none", "Nothing"], ["search", "A search"], ["product", "One product"], ...(await api.get("/categories")).map((c) => [`category:${c.id}`, `Category: ${c.name}`])] },
    { name: "linkValue", label: "Search words, or product number", value: ["search", "product"].includes(b.linkType) ? b.linkValue : "", help: "Only for a search or one product. The number is in the Products list, after #." },
    { name: "pincodes", label: "Only in these pincodes", value: b.pincodes?.join(", "), help: "Separate with commas. Leave empty for everywhere." }, ...dates(b), { name: "sortOrder", label: "Position", type: "number", value: b.sortOrder ?? 0, required: true, help: "Lower numbers come first" }, { ...active, value: b.isActive ?? true }],
  send: ({ opens, pincodes, linkValue, ...b }) => { const [linkType, id] = opens.split(":"); return { ...b, linkType, linkValue: id ?? linkValue.replace(linkType === "product" ? /^#/ : /^$/, ""), pincodes: pincodes.split(/[\s,]+/).filter(Boolean) }; },
  columns: [["", (b) => h("img", { src: b.imageUrl, alt: "" })], ["Banner", (b) => [h("b", {}, b.title), h("small", {}, b.pincodes.length ? b.pincodes.join(", ") : "Everywhere")]], ["When", period], ["Status", (b) => pill(b.isActive ? "active" : "hidden")], ["Position", (b) => b.sortOrder, true]],
});
const slots = simple({
  title: "Delivery times", path: "/slots", one: "delivery time", name: (s) => `${s.startTime} to ${s.endTime}`,
  intro: "Customers can choose one of these times for today, tomorrow or the day after. Without any, orders come as soon as possible. A shop that is closed now can take an order for a time when it is open; it is told when it opens.",
  fields: (s) => [{ name: "startTime", label: "From", type: "time", value: s.startTime, required: true }, { name: "endTime", label: "Until", type: "time", value: s.endTime, required: true }, { name: "maxOrders", label: "Orders per day at most", type: "number", value: s.maxOrders, help: "Leave empty for no limit" }, { ...active, value: s.isActive ?? true }],
  columns: [["Time", (s) => h("b", {}, `${s.startTime} to ${s.endTime}`)], ["Status", (s) => pill(s.isActive ? "active" : "hidden")], ["Orders per day", (s) => s.maxOrders ?? "No limit", true]],
});

const customers = list({
  title: "Customers", path: "/customers", search: "Name, mobile or email",
  render: (rows, draw) => table([["Customer", (u) => [h("b", {}, u.name || "No name"), h("small", {}, `Customer #${u.id}`), h("small", {}, u.email), !u.isDeleted && !u.canLogIn && h("small", {}, "Can't log in: no confirmed email")]], ["Mobile", (u) => u.isDeleted ? "" : [u.phone, u.phoneVerified && h("small", {}, "Checked by SMS"), u.codBlocked && h("small", {}, "No cash on delivery"), u.refused > 0 && h("small", { className: "error" }, `Refused ${u.refused} ${u.refused === 1 ? "order" : "orders"} at the door`)]], ["Joined", (u) => when(u.createdAt)], ["Status", (u) => [pill(u.isDeleted ? "hidden" : u.isBlocked ? "blocked" : "active", u.isDeleted ? "Deleted" : undefined), u.isVendor && [" ", pill("", "Vendor")]]], ["Orders", (u) => u.orders, true], ["Wallet", (u) => inr(u.wallet), true],
    ["", (u) => may() && !u.isDeleted && actions(button("Login email", () => formDialog(`Login email for ${u.name || u.phone}`, [{ name: "email", label: "Email (check that it is really theirs)", type: "email", value: u.email, required: true }], "Save", (b) => api.post(`/customers/${u.id}/email`, b).then(done("Email saved. They can now use Forgot password.", draw)))), button(u.isBlocked ? "Unblock" : "Block", () => confirmDialog(u.isBlocked ? "Unblock customer?" : "Block customer?", u.isBlocked ? "They can log in and order again." : `They are signed out and cannot log in.${u.isVendor ? " They also can't manage their shop." : ""}`, u.isBlocked ? "Unblock" : "Block", () => api.post(`/customers/${u.id}/block`, { blocked: !u.isBlocked }).then(done("Customer updated", draw))), u.isBlocked ? "small" : "small danger"),
      button("Wallet", () => formDialog(`Wallet of ${u.name || u.phone}: ${inr(u.wallet)}`, [{ name: "kind", label: "What to do", type: "select", value: "add", options: [["add", "Add money"], ["take", "Take money out"]] }, { name: "amount", label: "Amount (₹)", type: "money", required: true, help: "You pay for this money when they use it. It cannot be paid out." }, { name: "note", label: "Reason (shown to the customer)", required: true }], "Save", (b) => api.post(`/customers/${u.id}/wallet`, { amount: b.kind === "take" ? -b.amount : b.amount, note: b.note }).then(done("Saved", draw)))),
      button(u.codBlocked ? "Allow cash orders" : "Stop cash orders", () => confirmDialog(u.codBlocked ? "Allow cash on delivery again?" : "Stop cash on delivery for this customer?", u.codBlocked ? "They can order without paying first." : "For someone who refuses orders at the door. They can still order when they pay first.", "Save", () => api.post(`/customers/${u.id}/cod`, { blocked: !u.codBlocked }).then(done("Customer updated", draw)))),
      button("Delete account", () => confirmDialog("Delete this account for ever?", "Only do this when the person asked for it. Their name, mobile, email and addresses are removed. Bills and money records stay. This cannot be undone.", "Delete for ever", () => api.post(`/customers/${u.id}/delete`).then(done("Account deleted", draw))), "small danger"))]], rows, "No customers found"),
});

async function settings(reload) {
  const [s, legal] = await Promise.all([api.get("/settings"), api.get("/legal")]);
  return [head("Settings"), h("div", { className: "card" }, formEl([
    { name: "commissionBps", label: "Global commission %", type: "percent", value: s.commissionBps, required: true, help: "Used for every vendor without their own rate. Changes apply to new orders only." },
    { name: "maxRadiusKm", label: "How far other shops may deliver (km)", type: "number", value: s.maxRadiusKm, max: 100, required: true, help: "Each shop can choose less. For more, it applies and you decide the charge under Long distance. Your own store has no limit." },
    { name: "autoAreas", label: "Open a pincode by itself when a shop is near enough", type: "check", value: s.autoAreas },
    { name: "ownRadiusKm", label: "How far my own store delivers in those pincodes (km)", type: "number", value: s.ownRadiusKm, help: "Leave empty for no limit. Areas you added yourself are always included." },
    { name: "autoDeliveryFee", label: "Delivery fee in those pincodes (₹)", type: "money", value: s.autoDeliveryFee, required: true }, { name: "autoFreeAbove", label: "Free delivery above (₹)", type: "money", value: s.autoFreeAbove, help: "Leave empty to always charge" },
    { name: "autoMinOrder", label: "Minimum order (₹)", type: "money", value: s.autoMinOrder, required: true }, { name: "autoEtaMinutes", label: "Delivery time (minutes)", type: "number", value: s.autoEtaMinutes, required: true },
    { name: "upiId", label: "Your UPI ID", value: s.upiId, help: "Customers pay this ID. UPI stays unavailable in the app until it is set." }, { name: "upiName", label: "Name shown in UPI apps", value: s.upiName, required: true },
    { name: "upiQrUrl", label: "Your own QR image (optional)", type: "image", value: s.upiQrUrl, help: "If empty, each order gets a QR code with the exact amount filled in (recommended)." },
    { name: "upiEnabled", label: "Accept UPI", type: "check", value: s.upiEnabled }, { name: "codEnabled", label: "Accept cash on delivery", type: "check", value: s.codEnabled },
    { name: "codMaxOpen", label: "Cash orders one customer may have at the same time", type: "number", value: s.codMaxOpen, max: 50, help: "Protects shops from false orders. Leave empty for no limit." }, { name: "codMaxAmount", label: "Highest amount for a cash order (₹)", type: "money", value: s.codMaxAmount, help: "Leave empty for no limit" },
    { name: "phoneCheck", label: "Check the customer's mobile number with an SMS code", type: "select", value: s.phoneCheck, options: [["off", "No"], ["cod", "Before the first cash order"], ["all", "Before the first order"]], help: "Set up Online payment & SMS first. Turn this on when customers have app 1.0.0 or newer." },
    { name: "smsLogin", label: "Customers may log in with an SMS code", type: "check", value: s.smsLogin, help: "Only for numbers that were confirmed with an SMS code before. Everyone can still use the password. Every code costs you one SMS. Needs app 1.3.0 or newer." },
    { name: "codCollector", label: "Who keeps the cash on COD orders?", type: "select", value: s.codCollector, options: [["vendor", "The shop delivers and keeps the cash (owes you commission + delivery fee)"], ["platform", "You collect the cash (you owe the shop its earning)"]] },
    { name: "paymentWindowMinutes", label: "Minutes to pay before a UPI or online order is cancelled", type: "number", value: s.paymentWindowMinutes, required: true }, { name: "supportPhone", label: "Support mobile (shown to customers)", value: s.supportPhone },
    { name: "supportWhatsapp", label: "WhatsApp number for support", value: s.supportWhatsapp, help: "10 digits. The app then shows a WhatsApp button. Leave empty for no button." },
    { name: "returnDays", label: "Days to return or replace a product", type: "number", value: s.returnDays, max: 60, required: true, help: "0 = no returns. Which products can be returned is set per category. The refunds page changes along with this." },
    { name: "acceptRemindMinutes", label: "Remind a shop that has not accepted an order every (minutes)", type: "number", value: s.acceptRemindMinutes, max: 240, required: true, help: "You are told too, the first time. The order then shows under Orders > Late." },
    { name: "acceptCancelMinutes", label: "Cancel the order if the shop has not accepted it after (minutes)", type: "number", value: s.acceptCancelMinutes, max: 1440, help: "Must be more than the reminder. Leave empty to never cancel by itself. A UPI payment then waits under Refunds. New orders only." },
    { name: "pickupCheck", label: "Delivery people show a pickup code and add a photo when they collect an order", type: "check", value: s.pickupCheck, help: "The shop types in the code before it gives the goods away. Needs app 1.4.0 or newer for shops and delivery people. Nothing changes when a shop delivers by itself." },
    { name: "pickupMeters", label: "How near the shop a delivery person must be to see the pickup code (metres)", type: "number", value: s.pickupMeters, max: 5000, help: "200 is a good start. Leave empty to not check. Needs app 1.7.0 or newer for delivery people. A shop without a place on the map is not checked. If a GPS does not work, use Allow without location on the order." },
    { name: "offersOn", label: "Offer new orders to delivery people nearby", type: "check", value: s.offerDeliveries, help: "Everyone who is online in the app and near the shop is asked, and the first to accept brings it. You and the shop can still choose someone yourself." },
    { name: "offerKm", label: "How far from the shop delivery people are asked (km)", type: "number", value: s.offerKm, max: 100, required: true },
    { name: "deliveryCode", label: "Shops need the customer's 4-digit code to mark an order delivered", type: "check", value: s.deliveryCodeEnabled, help: "Turn this on when all shops have app 0.8.0 or newer: older apps cannot enter the code. The customer sees it in the app once the order is on its way." },
    { name: "alertEmail", label: "Email for alerts to you", type: "email", value: s.alertEmail, help: "You get an email when a payment waits for your check and when a new shop registers. If empty, it goes to the login email of your own store. The phone where your own store is logged in also rings." },
    { name: "referralReward", label: "Reward for a customer who invites a friend (₹)", type: "money", value: s.referralReward, required: true, help: "Goes into the wallet when the friend's first order has been delivered. 0 here and below = no invitations." }, { name: "referralWelcome", label: "Reward for the friend (₹)", type: "money", value: s.referralWelcome, required: true },
    { name: "referralMinOrder", label: "Only when that first order is at least (₹)", type: "money", value: s.referralMinOrder, required: true }, { name: "walletMaxBps", label: "How much of an order the wallet may pay (%)", type: "percent", value: s.walletMaxBps, max: 90, required: true, help: "You pay for wallet money, like a coupon: shops still earn their full price. At most 90%." },
    { name: "latestVersion", label: "App version on Google Play now (version code)", type: "number", value: s.latestAppVersion, help: "The whole number from the Play Console, for example 11. Older apps then show a small note about the update. Leave empty for no note." },
    { name: "minVersion", label: "Oldest app version that may still be used (version code)", type: "number", value: s.minAppVersion, help: "Everyone with an older app must update before they can go on. Only use this when an old version really no longer works, and after the new one can be downloaded." },
    { name: "businessName", label: "Your legal business name", value: s.businessName, help: "Printed on your bill for the delivery fee. Your own shop's goods use the GSTIN in Vendors > your store > Edit." },
    { name: "businessAddress", label: "Your business address", type: "textarea", value: s.businessAddress },
    { name: "businessGstin", label: "Your GSTIN", value: s.businessGstin, help: "Leave empty if you are not registered. The bill then shows no GST." },
    { name: "deliveryGstBps", label: "GST % included in the delivery fee", type: "percent", value: s.deliveryGstBps, help: "Ask your CA for the current rate." }, { name: "deliverySac", label: "SAC code for delivery", value: s.deliverySac, required: true },
    { name: "commissionGstBps", label: "GST % added to your commission", type: "percent", value: s.commissionGstBps, required: true, help: "Taken from the shop on top of the commission once your GSTIN is filled in. New orders only. Your own store is left out." }, { name: "commissionSac", label: "SAC code for commission", value: s.commissionSac, required: true, help: "Check this with your CA." },
    { name: "tcsMode", label: "Collect TCS from other shops", type: "select", value: s.tcsMode, options: [["off", "No"], ["collected", "Yes, when the customer's money comes to me"], ["all", "Yes, also when the shop keeps the COD cash"]], help: "Needs a separate TCS registration. Ask your CA which one applies to you." },
    { name: "tcsBps", label: "TCS %", type: "percent", value: s.tcsBps, required: true }, { name: "tcsGstin", label: "Your TCS GSTIN", value: s.tcsGstin, help: "The number from the TCS registration, with a C in the 14th place." },
    { name: "einvoice", label: "I must e-invoice: my turnover is above the government limit", type: "check", value: !!s.einvoiceFrom, help: "The limit was ₹5 crore a year when this was written; ask your CA. Applies to bills with a business GSTIN, from the moment you turn it on." },
    { name: "gstRates", label: "GST rates vendors can choose (%)", value: s.gstRates.map((r) => r / 100).join(", "), required: true, help: "Separate with commas. If the law changes a rate, change it here and then on the products." },
  ], "Save settings", ({ autoAreas, ownRadiusKm, autoDeliveryFee, autoFreeAbove, autoMinOrder, autoEtaMinutes, acceptRemindMinutes, acceptCancelMinutes, codMaxOpen, codMaxAmount, phoneCheck, latestVersion, minVersion, referralReward, referralWelcome, referralMinOrder, walletMaxBps, offersOn, offerKm, ...b }) => api.put("/settings", { ...b, offers: { on: offersOn, km: offerKm }, referral: { reward: referralReward, welcome: referralWelcome, minOrder: referralMinOrder, walletMaxBps }, cod: { phoneCheck, maxOpen: codMaxOpen, maxAmount: codMaxAmount }, versions: { latest: latestVersion, min: minVersion }, accept: { remindMinutes: acceptRemindMinutes, cancelMinutes: acceptCancelMinutes }, auto: { areas: autoAreas, ownRadiusKm, deliveryFee: autoDeliveryFee, freeAbove: autoFreeAbove, minOrder: autoMinOrder, etaMinutes: autoEtaMinutes }, gstRates: b.gstRates.split(",").filter((x) => x.trim()).map((x) => Math.round(Number(x) * 100)) }).then(done("Settings saved", reload)))), h("div", { className: "card" }, h("h2", {}, "Legal pages"),
    h("p", { className: "muted" }, "Customers, Google Play and payment companies read these. Ask a lawyer to check them before you publish the app."),
    actions([["privacy", "Privacy policy"], ["terms", "Terms of use"], ["refunds", "Cancellation and refunds"], ["delivery", "Delivery"], ["contact", "Contact us"]].map(([p, t]) => h("a", { href: `/${p}`, target: "_blank", rel: "noopener" }, t))),
    legal.missing.length ? h("p", { className: "error" }, `Still blank: ${legal.missing.join(", ")}. Business name, address and support mobile are in the form above.`) : h("p", {}, pill("active", "Complete")),
    formEl([
      { name: "supportEmail", label: "Support email", type: "email", value: s.supportEmail },
      { name: "grievanceName", label: "Complaints officer: name", value: s.grievanceName, help: "Indian e-commerce rules ask for a named person who handles complaints. In a small business this can be you." },
      { name: "grievanceRole", label: "Complaints officer: job title", value: s.grievanceRole, help: "For example: Owner, or Customer support manager" },
      { name: "grievancePhone", label: "Complaints officer: mobile", value: s.grievancePhone }, { name: "grievanceEmail", label: "Complaints officer: email", type: "email", value: s.grievanceEmail },
      { name: "reportProblemHours", label: "Hours after delivery to report a problem", type: "number", value: s.reportProblemHours, max: 720, help: "For example 24. Choose what you will really accept." },
      { name: "refundDays", label: "Working days to pay an approved refund", type: "number", value: s.refundDays, max: 30, help: "Choose what you can always keep, for example 5." },
      { name: "courtsCity", label: "City of the courts for disputes", value: s.courtsCity, help: "Usually the city of your business." },
    ], "Save legal pages", (v) => api.put("/legal", v).then(done("Legal pages saved", reload))))];
}

/* ---------- GST reports ---------- */
/** Finds the signed QR codes in whatever the portal gave: a JSON or CSV file, or cells pasted from Excel. */
function qrCodes(text) {
  return [...new Set(text.match(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g) ?? [])].filter((t) => {
    try { const d = JSON.parse(JSON.parse(atob(t.split(".")[1].replaceAll("-", "+").replaceAll("_", "/"))).data); return d.Irn && d.DocNo; } catch { return false; }
  });
}
async function einvoices() {
  const box = h("div", { className: "card" });
  const draw = async () => {
    const rows = await api.get("/einvoices");
    const sellers = new Map(rows.filter((r) => !r.problem).map((r) => [r.sellerGstin, r.sellerName]));
    const input = h("textarea", { rows: 3, "aria-label": "Portal result", placeholder: "Or paste the portal's result here" }), file = h("input", { type: "file", "aria-label": "Portal result file", accept: ".json,.csv,.txt" });
    box.replaceChildren(h("h2", {}, "E-invoices (IRN)"),
      h("p", { className: "muted" }, "Bills to businesses from sellers who must e-invoice (turned on in Settings, or under Vendors > Edit). 1. Download the file. 2. Upload it at einvoice1.gst.gov.in under Bulk Upload, logged in as that seller. 3. Bring the result back here. The number and QR code then appear on the bill."),
      table([["Bill", (r) => [h("b", {}, r.number), h("small", {}, r.date)]], ["Seller", (r) => [r.sellerName, h("small", {}, r.sellerGstin)]], ["Buyer", (r) => r.buyerName], ["Total", (r) => inr(r.total), true], ["", (r) => r.problem ? h("span", { className: "error" }, r.problem) : "Ready"]], rows, "None waiting"),
      ...(rows.length ? [actions([...sellers].map(([gstin, name]) => button(`Download for ${name}`, async () => openFile((await api.post("/einvoices/file", { gstin })).path)))),
        h("div", { className: "field" }, h("span", {}, "Result from the portal"), file, input), h("div", { className: "actions" }, button("Save numbers", async () => {
          const codes = qrCodes(input.value + "\n" + (file.files[0] ? await file.files[0].text() : ""));
          if (!codes.length) throw new Error("No signed QR codes found. If you have an Excel file, open it, copy all cells and paste them here.");
          let saved = 0; const problems = [];
          for (let i = 0; i < codes.length; i += 40) { const r = await api.post("/einvoices/numbers", { codes: codes.slice(i, i + 40) }); saved += r.saved; problems.push(...r.problems); }
          await draw(); toast(`${saved} saved.${problems.length ? ` Not saved: ${problems.slice(0, 5).join("; ")}` : ""}`);
        }, "primary"))] : []));
  };
  await draw();
  return box;
}

async function gst() {
  const now = new Date(Date.now() + 330 * 60000), months = Array.from({ length: 18 }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  const name = (m) => new Date(`${m}-01T00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", month: "long", year: "numeric" });
  const shops = (await api.get("/vendors")).items, bills = await api.get("/commission-bills");
  const st = { month: months[0], seller: "mine" }, body = h("div");
  const select = (key, text, options) => h("select", { "aria-label": text, onchange: (e) => { st[key] = e.target.value; draw(); } }, options.map(([v, t]) => h("option", { value: v }, t)));
  const download = async (body) => {
    const r = await api.post("/gst/export", { ...st, ...body });
    openFile(r.path);
    if (r.notes.length) dialog("Please check", r.notes.map((n) => h("p", {}, n)));
  };
  const get = (file, text) => button(text, () => download({ file }));
  const tax = [["igst", "IGST"], ["cgst", "CGST"], ["sgst", "SGST/UTGST"]];
  const get3b = () => formDialog(`GSTR-3B for ${name(st.month)}`, [
    ...tax.map(([k, t]) => ({ name: `credit_${k}`, label: `${t} credit on your purchases (₹)`, type: "money", value: 0, required: true, help: k === "igst" ? "Copy these three from GSTR-2B on the GST portal. This app does not know your purchases." : undefined })),
    ...tax.map(([k, t]) => ({ name: `back_${k}`, label: `${t} credit to give back (₹)`, type: "money", value: 0, required: true, help: k === "igst" ? "For example for 0% goods (Rule 42). Ask your CA." : undefined })),
  ], "Make file", (b) => { const pick = (p) => Object.fromEntries(tax.map(([k]) => [k, b[`${p}_${k}`]])); return download({ file: "gstr3b-json", credit: pick("credit"), giveBack: pick("back") }); });
  const stat = (t, v) => h("div", { className: "stat" }, h("span", {}, t), h("b", {}, v));
  const draw = async () => {
    try {
      const r = await api.get(`/gst?${new URLSearchParams(st)}`), t = r.totals;
      body.replaceChildren(
        r.missing.length ? h("p", { className: "error" }, `Not complete: ${r.missing.length} dispatched order${r.missing.length === 1 ? " has" : "s have"} no bill yet (${r.missing.slice(0, 10).join(", ")}${r.missing.length > 10 ? ", …" : ""}). Press Bill PDF on the order to see what is missing.`) : "",
        h("div", { className: "stats" }, stat("Bills", r.bills), stat("Credit notes", r.creditNotes), stat("Value without GST", inr(t.taxable)), stat("CGST", inr(t.cgst)), stat("SGST/UTGST", inr(t.sgst)), stat("IGST", inr(t.igst)), stat("Total", inr(t.total))),
        h("div", { className: "card" }, h("h2", {}, "Files for your CA"), h("p", { className: "muted" }, "They open in Excel or Google Sheets. Credit notes are negative."), actions(get("bills", "All bills"), get("hsn", "HSN summary"), get("gstr8", "GSTR-8 (TCS)")),
          h("h2", {}, "Files to upload on the GST portal"), h("p", { className: "muted" }, "In the GST portal open the return and choose Prepare Offline > Upload. Check the figures there with your CA before you file. GSTR-1 and GSTR-3B are for the seller chosen above; GSTR-8 is always yours. File GSTR-1 before GSTR-3B."), actions(get("gstr1-json", "GSTR-1 (JSON)"), button("GSTR-3B (JSON)", get3b), get("gstr8-json", "GSTR-8 (JSON)"))),
        h("div", { className: "card" }, h("h2", {}, "By HSN/SAC and rate"), table([["HSN/SAC", (x) => x.code || "Not set"], ["Seller GSTIN", (x) => x.sellerGstin || "None"], ["GST", (x) => x.gstBps == null ? "-" : pct(x.gstBps), true], ["Quantity", (x) => x.qty, true], ["Value", (x) => inr(x.taxable), true], ["CGST", (x) => inr(x.cgst), true], ["SGST/UTGST", (x) => inr(x.sgst), true], ["IGST", (x) => inr(x.igst), true]], r.hsn, "No bills in this month")),
        h("div", { className: "card" }, h("h2", {}, "GSTR-8: sales by other shops"), table([["Shop", (x) => [h("b", {}, x.storeName), h("small", {}, `${x.sellerNo}${x.registered ? "" : " (not registered)"}`)]], ["Supplied", (x) => inr(x.supplied), true], ["Returned", (x) => inr(x.returned), true], ["Net", (x) => inr(x.net), true], ["TCS", (x) => inr(x.cgst + x.sgst + x.igst), true]], r.gstr8, "Nothing recorded. TCS is turned on in Settings.")));
    } catch (e) { body.replaceChildren(h("p", { className: "error" }, e.message)); }
  };
  await draw();
  return [head("GST reports", select("month", "Month", months.map((m) => [m, name(m)])), select("seller", "Whose bills", [["mine", "My own filing"], ["all", "Everyone"], ...shops.filter((v) => !v.isPlatformStore).map((v) => [v.id, v.storeName])])), body, await einvoices(),
    h("div", { className: "card" }, h("h2", {}, "Commission bills to shops"), h("p", { className: "muted" }, "Made automatically after each month ends, once your GSTIN is in Settings. The shop sees them in its app."),
      table([["Bill", (b) => [h("b", {}, b.number), h("small", {}, b.kind === "credit_note" ? "Credit note" : "Tax invoice")]], ["Shop", (b) => b.storeName], ["Month", (b) => name(b.period)], ["Total", (b) => inr(b.total), true], ["", (b) => actions(button("PDF", async () => openFile((await api.post(`/commission-bills/${b.id}/link`)).path)))]], bills, "None yet"))];
}

/* ---------- outgoing email ---------- */
async function email(reload) {
  const m = await api.get("/mail"), saved = m.source === "admin", keep = saved ? "Leave empty to keep the saved one." : "";
  const clean = (b) => ({ ...b, smtpPort: b.smtpPort ?? 587 });
  const form = formEl([
    { name: "provider", label: "Send emails with", type: "select", value: m.provider ?? "brevo", options: [["brevo", "Brevo (works on Render's free plan)"], ["gmail", "Gmail"], ["smtp", "Other mail server (SMTP)"]] },
    { name: "fromEmail", label: "Your sending email address", type: "email", value: m.fromEmail, required: true, placeholder: "you@gmail.com" },
    { name: "smtpHost", label: "SMTP server", value: m.smtpHost, placeholder: "smtp.example.com" }, { name: "smtpPort", label: "Port", type: "number", value: m.smtpPort ?? 587, help: "Usually 587, or 465." },
    { name: "smtpUser", label: "Username", value: m.smtpUser, help: "Usually your full email address." },
    { name: "secret", label: "Password", type: "password", help: " " },
  ], "Save email settings", async (b) => {
    const r = await api.put("/mail", clean(b));
    toast(r.problem ? "Saved, but not connected" : "Saved and connected. Now send a test email."); await reload();
  });
  const guide = {
    brevo: ["Brevo API key", ["Create a free account on brevo.com.", "In Senders, add and verify the email address you want to send from.", "In SMTP & API > API keys, create a key and paste it below."]],
    gmail: ["Gmail app password", ["Turn on 2-Step Verification in your Google account.", "Open myaccount.google.com/apppasswords and create an app password.", "Paste the 16 letters below. Your normal Gmail password will not work.", "Gmail does not work on Render's free plan. Use Brevo there."]],
    smtp: ["Password", ["Your email or hosting company gives you these details.", "SMTP does not work on Render's free plan. Use Brevo there."]],
  };
  const el = form.elements, steps = h("ol", { className: "steps" });
  const show = () => {
    const [name, lines] = guide[el.provider.value];
    for (const k of ["smtpHost", "smtpPort", "smtpUser"]) el[k].closest(".field").hidden = el.provider.value !== "smtp";
    el.secret.closest(".field").firstChild.textContent = name;
    el.secret.closest(".field").querySelector("small").textContent = keep;
    steps.replaceChildren(...lines.map((t) => h("li", {}, t)));
  };
  const tag = h("span"), near = h("span", { role: "status", className: "near" }); // in the title, and next to the button
  const setTag = (state) => [tag, near].forEach((t) => t.replaceChildren(state === "yes" ? pill("active", "✓ Connected") : state === "no" ? pill("rejected", "✕ Not connected") : pill("pending", state === "changed" ? "Not tested" : "Not set up")));
  setTag(m.connected ? "yes" : !m.configured ? "none" : saved ? "no" : "changed");
  const why = h("p", { className: "error", role: "alert" });
  const test = h("button", { type: "button", className: "btn" }, "Test connection");
  let turn = 0; // a result for values that were edited meanwhile must not show as Connected
  form.addEventListener("input", () => { turn++; why.textContent = ""; setTag("changed"); });
  test.addEventListener("click", async () => {
    if (!form.reportValidity()) return;
    const mine = ++turn; test.disabled = true; test.textContent = "Connecting…"; why.textContent = "";
    try { await api.post("/mail/connect", clean(await form.values())); if (mine === turn) { setTag("yes"); toast("Connected"); } }
    catch (e) { if (mine === turn) { setTag("no"); why.textContent = e.message; } }
    finally { test.disabled = false; test.textContent = "Test connection"; }
  });
  form.querySelector(".foot").before(why); form.querySelector(".foot").prepend(near, test);
  el.provider.addEventListener("change", show); el.provider.closest(".field").after(steps); show();
  return [head("Email"),
    h("div", { className: "card" }, h("h2", {}, "Outgoing email ", tag),
      h("p", { className: "muted" }, "Used for sign-up codes, forgot password codes and welcome emails. ", !m.configured && "Until this is set up, customers and vendors can't sign up or reset a password.", m.source === "server" && "Now using the settings on the server. Saving here replaces them."), form),
    m.configured && h("div", { className: "card" }, h("h2", {}, "Send a test email"),
      formEl([{ name: "to", label: "Send to", type: "email", required: true, placeholder: "you@gmail.com" }], "Send test", (b) => api.post("/mail/test", b).then(done("Test email sent. Check the inbox and the spam folder."))))].filter(Boolean);
}

/* ---------- push notifications ---------- */
async function push(reload) {
  const p = await api.get("/push");
  return [head("Notifications"),
    h("div", { className: "card" }, h("h2", {}, "Firebase ", pill(p.configured ? "active" : "pending", p.configured ? "✓ Connected" : "Not set up")),
      h("p", { className: "muted" }, "Rings the shop for a new order and tells customers about every step. ", p.configured ? `Project ${p.projectId}. ${p.people} people have a phone registered.` : "Until this is set up, people only see changes while the app is open."),
      h("ol", { className: "steps" }, ["Open console.firebase.google.com and create a project. It is free.", "Add an Android app with the package name com.sukoonmart.customer and download google-services.json.", "In Project settings > Service accounts press Generate new private key. Keep that file secret: do not send it to anyone.", "Choose both files here."].map((t) => h("li", {}, t))),
      formEl([
        { name: "googleServices", label: "google-services.json", type: "file", accept: ".json,application/json", required: true },
        { name: "serviceAccount", label: "Private key file", type: "file", accept: ".json,application/json", required: true, help: "Stored in the database and never shown again." },
      ], p.configured ? "Replace" : "Connect", async (b) => { await api.put("/push", b); toast("Connected. Phones register the next time the app is opened."); await reload(); })),
    p.configured && h("div", { className: "card" }, h("h2", {}, "Send a test"),
      formEl([{ name: "phone", label: "Mobile number of an account that is logged in on a phone", required: true }], "Send test", (b) => api.post("/push/test", b).then(done("Sent. Look at the phone."))))].filter(Boolean);
}

/* ---------- messages to all customers ---------- */
async function messages(reload) {
  const rows = await api.get("/broadcasts"), list = (t) => t.split(/[\s,]+/).filter(Boolean);
  const form = formEl([
    { name: "title", label: "Title", required: true, placeholder: "Diwali offer" }, { name: "body", label: "Message", type: "textarea", required: true, help: "At most 240 letters. Short messages are read more." },
    { name: "productId", label: "Opens this product (number)", type: "number", help: "Optional. The number is in the Products list, after #." }, { name: "pincodes", label: "Only customers with an address in these pincodes", help: "Separate with commas. Leave empty for everyone." },
  ], "Check and send", async (b) => {
    const body = { ...b, pincodes: list(b.pincodes) }, { people } = await api.post("/broadcasts/reach", { pincodes: body.pincodes });
    if (!people) throw new Error("Nobody would get this message. Check the pincodes.");
    confirmDialog(`Send to ${people} ${people === 1 ? "customer" : "customers"}?`, `${b.title}: ${b.body}. This cannot be taken back.`, "Send now", () => api.post("/broadcasts", body).then(done("Sent", reload)));
  });
  return [head("Messages"), h("div", { className: "card" }, h("h2", {}, "Message to all customers"), h("p", { className: "muted" }, "Appears as a notification and in the list in the app and on the website. Customers can switch offers off in their profile, so do not send too many."), form),
    table([["Message", (b) => [h("b", {}, b.title), h("small", {}, b.body), b.productName && h("small", {}, `Opens ${b.productName}`)]], ["To", (b) => b.pincodes.length ? b.pincodes.join(", ") : "Everyone"], ["When", (b) => when(b.createdAt)], ["People", (b) => b.people, true], ["Opened the list", (b) => b.seen, true]], rows, "Nothing sent yet")];
}

/* ---------- online payment and SMS ---------- */
async function connect(reload) {
  const [g, s, m] = await Promise.all([api.get("/gateway"), api.get("/sms"), api.get("/maps")]), keep = "Leave empty to keep the saved one.";
  return [head("Payment, SMS & maps"),
    h("div", { className: "card" }, h("h2", {}, "Razorpay ", pill(g.configured && g.enabled ? "active" : "pending", !g.configured ? "Not set up" : !g.enabled ? "Turned off" : g.test ? "Test mode" : "✓ Working")),
      h("p", { className: "muted" }, "Customers pay by UPI, card or net banking on Razorpay's page, and the order goes to the shop by itself. Razorpay takes a fee from each payment.", g.test && " You are using test keys: no real money moves."),
      h("ol", { className: "steps" }, ["Open an account on razorpay.com and finish the KYC. They will ask for your website: give the links of the legal pages from Settings.", "In Account & Settings > API keys, generate a key and paste both parts here.", "After saving, add the webhook that is shown below."].map((t) => h("li", {}, t))),
      formEl([
        { name: "keyId", label: "Key ID", value: g.keyId, required: true, placeholder: "rzp_live_..." }, { name: "keySecret", label: "Key secret", type: "password", help: g.configured ? keep : "Stored in the database and never shown again." },
        { name: "enabled", label: "Offer online payment in the app", type: "check", value: g.configured ? g.enabled : true },
      ], "Save and check", (b) => api.put("/gateway", b).then(done("Razorpay accepted the keys", reload))),
      g.configured && [h("h2", {}, "Webhook"), h("p", { className: "muted" }, "In Razorpay open Account & Settings > Webhooks > Add. Choose the event payment_link.paid and copy these two. Without it payments are still found, but up to a minute later."),
        h("p", {}, "URL: ", h("code", {}, g.webhookUrl)), h("p", {}, "Secret: ", h("code", {}, g.webhookSecret))]),
    h("div", { className: "card" }, h("h2", {}, "Google Maps ", pill(m.configured ? "active" : "pending", m.configured ? "✓ Working" : "Not set up")),
      h("p", { className: "muted" }, "Shows customers and delivery people the road on the live map, and when the order arrives in today's traffic. Without it the map shows a straight line and the usual delivery time. Google charges above a free monthly amount."),
      h("ol", { className: "steps" }, ["Open console.cloud.google.com, create a project and turn billing on.", "Under APIs & Services turn on Routes API and Maps SDK for Android.", "Create a key only for this server: restrict it to Routes API. Paste it here.", "Create a second key for the app: restrict it to Maps SDK for Android and to the package com.sukoonmart.customer. Give it to your developer, who builds the app with it. Without it the app does not use this.", "Under Quotas set a daily limit for Routes API, so that a bill can never surprise you."].map((t) => h("li", {}, t))),
      formEl([{ name: "apiKey", label: "Server key", type: "password", required: true, help: "Stored in the database and never shown again." }], "Save and check", (b) => api.put("/maps", b).then(done("Google accepted the key", reload))),
      m.configured && button("Turn off", () => confirmDialog("Turn Google Maps off?", "The live map then shows a straight line and the usual delivery time.", "Turn off", () => api.put("/maps", { apiKey: "" }).then(done("Turned off", reload))))),
    h("div", { className: "card" }, h("h2", {}, "SMS codes (MSG91) ", pill(s.configured ? "active" : "pending", s.configured ? "Set up" : "Not set up")),
      h("p", { className: "muted" }, "Used to check that a customer's mobile number is real. Turn the check on under Settings afterwards."),
      h("ol", { className: "steps" }, ["Open an account on msg91.com.", "Register your business and the text of the SMS for DLT. Indian law asks for this; MSG91 explains how. It can take a few days.", "In MSG91 open OTP > Templates, make a template with ##OTP## in it and copy its ID.", "Copy the auth key from your MSG91 account."].map((t) => h("li", {}, t))),
      formEl([{ name: "authKey", label: "Auth key", type: "password", help: s.configured ? keep : "Stored in the database and never shown again." }, { name: "templateId", label: "Template ID", value: s.templateId, required: true }], "Save", (b) => api.put("/sms", b).then(done("Saved. Now send a test.", reload))),
      s.configured && [h("h2", {}, "Send a test"), formEl([{ name: "phone", label: "Mobile number", required: true }], "Send test SMS", (b) => api.post("/sms/test", b).then(done("MSG91 accepted it. Look at the phone.")))])];
}

/* ---------- crashes of the app ---------- */
const crashes = list({
  title: "App crashes", path: "/crashes",
  render: (rows, draw) => table([
    ["Crash", (c) => [h("b", {}, c.title), h("small", {}, `${label(c.app)} app, version ${c.version}`)]], ["Times", (c) => c.count, true], ["Last", (c) => [when(c.lastAt), h("small", {}, `First ${when(c.firstAt)}`)]], ["First phone", (c) => [c.device, h("small", {}, `Android ${c.android}`)]],
    ["", (c) => actions(button("Details", () => dialog(c.title, h("p", { className: "muted" }, "Send this text and the version to your developer."), h("pre", { className: "trace" }, c.trace))), button("Remove", () => api.post("/crashes/forget", { fingerprint: c.fingerprint }).then(done("Removed. It comes back if it happens again.", draw))))],
  ], rows, "No crashes. Good."),
});

/* ---------- logins ---------- */
const ROLES = [["orders", "Orders: orders, products and categories"], ["accounts", "Accounts: payments, refunds, vendor money and GST"], ["owner", "Owner: everything, including settings and logins"]];
async function staff(reload) {
  const rows = await api.get("/staff");
  const password = { name: "password", label: "First password", type: "password", required: true, help: "At least 8 characters. They must choose their own when they log in." };
  return [head("Staff", button("Add login", () => formDialog("Add login", [
    { name: "name", label: "Name", required: true }, { name: "username", label: "Username", required: true, help: "What they type to log in, for example ravi" },
    { name: "role", label: "What they do", type: "select", value: "orders", options: ROLES }, password,
  ], "Add login", (b) => api.post("/staff", b).then(done("Login added", reload))), "primary")),
    h("p", { className: "muted" }, "Give each person their own login, so the change record shows who did what. Switch a login off when someone leaves."),
    table([["Name", (a) => [h("b", {}, a.name || a.username), a.id === me.id && [" ", pill("", "You")], h("small", {}, a.username)]], ["Role", (a) => label(a.role)],
      ["Status", (a) => [pill(a.isActive ? "active" : "blocked", a.isActive ? "Active" : "Switched off"), a.isActive && a.mustChangePassword && h("small", {}, "Has not chosen a password yet")]], ["Last login", (a) => when(a.lastLoginAt) || "Never"],
      ["", (a) => actions(
        button("Edit", () => formDialog(`Edit ${a.username}`, [{ name: "name", label: "Name", value: a.name, required: true }, ...(a.id === me.id ? [] : [{ name: "role", label: "What they do", type: "select", value: a.role, options: ROLES }, { name: "isActive", label: "Can log in", type: "check", value: a.isActive }])],
          "Save", (b) => api.put(`/staff/${a.id}`, { role: a.role, isActive: a.isActive, ...b }).then(done("Saved", reload)))),
        a.id !== me.id && button("New password", () => formDialog(`New password for ${a.username}`, [password], "Save", (b) => api.post(`/staff/${a.id}/password`, b).then(done("Saved. They are signed out everywhere.", reload)))))]], rows)];
}
export const passwordForm = (after) => formEl([{ name: "current", label: "Current password", type: "password", required: true }, { name: "password", label: "New password", type: "password", required: true, help: "At least 8 characters" }, { name: "again", label: "New password again", type: "password", required: true }],
  "Change password", async ({ again, ...b }) => {
    if (again !== b.password) throw new Error("The two new passwords are not the same");
    await api.post("/password", b); toast("Password changed. Other devices are signed out."); await after();
  });
const myPassword = async (reload) => [head("My password"), h("div", { className: "card" }, passwordForm(reload))];

const DID = {
  "LOGIN": "Logged in", "RESET on the server": "Password reset on the server", "POST /password": "Changed their own password",
  "POST /vendor-orders/:id/status": "Moved order", "POST /vendor-orders/:id/cancel": "Cancelled order", "POST /vendor-orders/:id/remove-items": "Removed items from order", "POST /vendor-orders/:id/refund": "Refunded order",
  "POST /payments/:id/review": "Checked payment", "POST /refunds/:id/resolve": "Closed refund", "POST /vendors/:id/status": "Changed vendor status", "PUT /vendors/:id": "Edited vendor", "POST /vendors/:id/settle": "Recorded settlement",
  "POST /ranges/:id/approve": "Approved long distance", "POST /ranges/:id/reject": "Rejected long distance", "POST /ranges/:id/stop": "Stopped long distance",
  "PUT /products/:id": "Edited product", "POST /products/:id/block": "Blocked or unblocked product", "DELETE /products/:id": "Deleted product", "POST /categories": "Added category", "PUT /categories/:id": "Edited category", "DELETE /categories/:id": "Deleted category",
  "POST /areas": "Added area", "PUT /areas/:id": "Edited area", "DELETE /areas/:id": "Deleted area", "POST /customers/:id/block": "Blocked or unblocked customer", "POST /customers/:id/email": "Changed login email of customer", "POST /customers/:id/delete": "Deleted account of customer",
  "POST /returns/:id/approve": "Approved return", "POST /returns/:id/collect": "Marked return as collected", "POST /returns/:id/replace": "Finished replacement", "POST /returns/:id/refund": "Refunded return", "POST /returns/:id/decline": "Declined return",
  "POST /riders": "Added delivery person", "POST /riders/:id/active": "Switched delivery person on or off", "POST /riders/:id/cash": "Received cash from", "POST /vendor-orders/:id/rider": "Chose delivery person for", "POST /vendor-orders/:id/waive-arrival": "Allowed without the location check:", "POST /reviews/:id/hide": "Hid or showed review of",
  "POST /vendor-orders/:id/failed": "Marked as not delivered", "POST /riders/:id/pay": "Paid", "POST /riders/:id/rate": "Changed the pay of", "POST /customers/:id/wallet": "Changed wallet of customer", "POST /broadcasts": "Sent a message to customers",
  "POST /coupons": "Added coupon", "PUT /coupons/:id": "Edited coupon", "DELETE /coupons/:id": "Deleted coupon", "POST /banners": "Added banner", "PUT /banners/:id": "Edited banner", "DELETE /banners/:id": "Deleted banner",
  "POST /slots": "Added delivery time", "PUT /slots/:id": "Edited delivery time", "DELETE /slots/:id": "Deleted delivery time",
  "PUT /settings": "Changed settings", "PUT /legal": "Changed legal pages", "PUT /mail": "Changed email settings", "POST /mail/test": "Sent a test email", "PUT /push": "Changed notification settings", "POST /push/test": "Sent a test notification",
  "POST /problems/:id/close": "Answered problem", "POST /refunds/:id/online": "Refunded through Razorpay", "POST /customers/:id/cod": "Changed cash orders of customer", "PUT /gateway": "Changed online payment", "PUT /maps": "Changed Google Maps", "PUT /sms": "Changed SMS settings", "POST /sms/test": "Sent a test SMS", "POST /crashes/forget": "Removed a crash",
  "POST /staff": "Added login", "PUT /staff/:id": "Edited login", "POST /staff/:id/password": "Gave a new password", "POST /gst/export": "Downloaded GST report", "POST /einvoices/file": "Downloaded e-invoice file", "POST /einvoices/numbers": "Added e-invoice numbers",
};
const MONEY = /price|mrp|fee|amount|payPerDelivery|referral|minOrder|freeAbove|subtotal|maxDiscount/i, words = (k) => label(k.replace(/Bps$/, "").replace(/([A-Z])/g, " $1").toLowerCase());
const shown = (k, v) => v == null || v === "" ? "empty" : v === true ? "yes" : v === false ? "no" : typeof v === "number" && /bps/i.test(k) ? pct(v) : typeof v === "number" && MONEY.test(k) ? inr(v) : typeof v === "object" ? JSON.stringify(v) : String(v);
const log = async (reload) => {
  const people = await api.get("/staff");
  return list({
    title: "Change record", path: "/log",
    render: (rows) => table([["When", (l) => when(l.createdAt)], ["Who", (l) => [l.name || l.username, h("small", {}, l.username)]], ["What", (l) => [h("b", {}, DID[l.action] ?? l.action), l.target && h("small", {}, l.target)]],
      ["Details", (l) => Object.entries(JSON.parse(l.detail)).map(([k, v]) => h("small", {}, `${words(k)}: ${l.action.startsWith("PUT") && Array.isArray(v) && v.length === 2 ? `${shown(k, v[0])} → ${shown(k, v[1])}` : shown(k, v)}`))]], rows, "Nothing recorded yet"),
    people,
  })(reload);
};

export const pages = { dashboard: ["Dashboard", dashboard], profit: ["Profit", profit], orders: ["Orders", orders, "lateOrders"], payments: ["Payments", payments, "paymentsToVerify"], refunds: ["Refunds", refunds, "refundsPending"], problems: ["Problems", problems, "problemsOpen"], returns: ["Returns", returns, "returnsOpen"], riders: ["Delivery people", riders], vendors: ["Vendors", vendors, "vendorsPending"], ranges: ["Long distance", ranges, "rangesPending"], products: ["Products", products], categories: ["Categories", categories], areas: ["Delivery areas", areas], slots: ["Delivery times", slots], coupons: ["Coupons", coupons], banners: ["Banners", banners], messages: ["Messages", messages], reviews: ["Reviews", reviews], gst: ["GST reports", gst], customers: ["Customers", customers], email: ["Email", email], push: ["Notification setup", push], connect: ["Payment, SMS & maps", connect], crashes: ["App crashes", crashes], settings: ["Settings", settings], staff: ["Staff", staff], log: ["Change record", log], password: ["My password", myPassword] };
const FOR = { orders: ["dashboard", "orders", "problems", "returns", "riders", "banners", "reviews", "products", "categories", "customers", "password"], accounts: ["dashboard", "orders", "payments", "refunds", "problems", "returns", "riders", "vendors", "gst", "password"] };
/** The menu in groups, so that a page is found quickly. */
export const GROUPS = [["Every day", ["dashboard", "orders", "payments", "refunds", "problems", "returns"]], ["Goods", ["products", "categories", "reviews"]], ["Shops and delivery", ["vendors", "riders", "areas", "slots", "ranges"]],
  ["Customers and offers", ["customers", "coupons", "banners", "messages"]], ["Money", ["profit", "gst"]], ["Setup", ["settings", "connect", "email", "push", "staff", "log", "crashes", "password"]]];
export const myPages = () => Object.fromEntries(Object.entries(pages).filter(([k]) => me.role === "owner" || FOR[me.role]?.includes(k)));

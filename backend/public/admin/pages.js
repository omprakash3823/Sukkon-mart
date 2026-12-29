import { actions, api, button, confirmDialog, dialog, formDialog, formEl, h, inr, label, openFile, pct, pill, table, toast, when } from "./lib.js";

const head = (title, ...tools) => h("div", { className: "head" }, h("h1", {}, title), h("div", { className: "tools" }, tools));
/** A searchable, filterable, paged list. */
function list({ title, path, statuses, search, render, tools = [] }) {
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
      tools), body];
  };
}
const done = (msg, ...after) => async () => { toast(msg); for (const f of after) await f(); };

const stateField = async (value, auto) => ({ name: "stateCode", label: "State", type: "select", value: value ?? "", options: [["", auto], ...(await api.get("/states")).map(([c, n]) => [c, `${n} (${c})`])] });

/* ---------- dashboard ---------- */
function salesChart(daily) {
  const W = 760, H = 190, base = 160, max = Math.max(...daily.map((d) => d.sales), 1), step = W / daily.length, ns = "http://www.w3.org/2000/svg";
  const s = (tag, a, text) => { const e = document.createElementNS(ns, tag); for (const k in a) e.setAttribute(k, a[k]); if (text != null) e.textContent = text; return e; };
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": "Delivered sales for the last 14 days" });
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
  return [head("Dashboard"),
    h("div", { className: "stats" }, stat("My commission", inr(d.commission), "hero"), stat("Total sales (delivered)", inr(d.totalSales)), stat("My store sales", inr(d.ownStoreSales)), stat("Vendor earnings", inr(d.vendorEarnings)), stat("Delivery fees", inr(d.deliveryFees))),
    h("div", { className: "card" }, h("h2", {}, "Delivered sales, last 14 days"), salesChart(d.daily)),
    h("div", { className: "stats" }, stat("Orders today", d.ordersToday), stat("Open orders", d.openOrders), stat("Payments to verify", d.paymentsToVerify), stat("Refunds pending", d.refundsPending), stat("Vendors to approve", d.vendorsPending), stat("Customers", d.customers))];
}

/* ---------- orders ---------- */
const NEXT = { placed: "accepted", accepted: "packed", packed: "out_for_delivery", out_for_delivery: "delivered" };
const reason = (title, yes, fn) => formDialog(title, [{ name: "reason", label: "Reason", required: true }], yes, fn);
const orders = list({
  title: "Orders", path: "/orders", search: "Order no. or full mobile", statuses: ["awaiting_payment", "placed", "accepted", "packed", "out_for_delivery", "delivered", "cancelled", "refunded"],
  render: (rows, draw) => rows.length ? h("div", {}, rows.map((o) => h("article", { className: "order" },
    h("header", {}, h("div", {}, h("b", {}, o.code), " ", pill(o.status), h("div", { className: "muted" }, `${when(o.createdAt)} · ${o.address.recipient}, ${o.address.phone}`), h("div", { className: "muted" }, `${o.address.line1}, ${o.address.landmark ? o.address.landmark + ", " : ""}${o.address.city} ${o.address.pincode}`), o.note && h("div", {}, `Note: ${o.note}`)),
      h("div", {}, h("b", {}, inr(o.total)), " ", pill(o.paymentStatus, o.paymentMethod === "cod" ? "Cash on delivery" : `UPI ${o.paymentStatus}`), h("div", { className: "muted" }, `Items ${inr(o.subtotal)} + delivery ${inr(o.deliveryFee)}`),
        o.vendorOrders.some((v) => ["out_for_delivery", "delivered"].includes(v.status) || v.bills.length) && button("Bill PDF", async () => openFile((await api.post(`/orders/${o.id}/invoice`)).path)))),
    o.vendorOrders.map((v) => h("section", { className: "part" },
      h("div", {}, h("b", {}, v.storeName), " ", pill(v.status), h("ul", {}, v.items.map((i) => h("li", {}, `${i.name} (${i.unit}) × ${i.qty} = ${inr(i.lineTotal)}`))), v.cancelReason && h("div", { className: "muted" }, `Reason: ${v.cancelReason}`), v.bills.length > 0 && h("div", { className: "muted" }, `Bills: ${v.bills.join(", ")}`)),
      h("div", {}, h("div", { className: "muted" }, `Commission ${pct(v.commissionBps)}: ${inr(v.commission)} · Vendor earns ${inr(v.vendorEarning)}`), actions(
        NEXT[v.status] && button(`Mark ${label(NEXT[v.status]).toLowerCase()}`, () => api.post(`/vendor-orders/${v.id}/status`, { status: NEXT[v.status] }).then(done("Order updated", draw))),
        (NEXT[v.status] || v.status === "awaiting_payment") && button("Cancel", () => reason(v.status === "awaiting_payment" ? "Cancel the whole order" : `Cancel ${v.storeName} part`, "Cancel order", (b) => api.post(`/vendor-orders/${v.id}/cancel`, b).then(done("Order cancelled", draw))), "small danger"),
        v.status === "delivered" && button("Refund", () => reason(`Refund ${inr(v.total)}`, "Create refund", (b) => api.post(`/vendor-orders/${v.id}/refund`, b).then(done("Refund added to Refunds", draw))), "small danger")))))))) : h("div", { className: "scroll empty" }, "No orders found"),
});

/* ---------- payments & refunds ---------- */
const payments = list({
  title: "UPI payments", path: "/payments", statuses: ["submitted", "verified", "rejected"],
  render: (rows, draw) => table([
    ["Order", (p) => [h("b", {}, p.orderCode), h("small", {}, when(p.createdAt))]], ["Customer", (p) => [p.name || "No name", h("small", {}, p.phone)]],
    ["UTR", (p) => p.utr], ["Status", (p) => [pill(p.status), p.note && h("small", {}, p.note)]], ["Amount", (p) => inr(p.amount), true],
    ["", (p) => actions(p.hasScreenshot ? button("Screenshot", async () => { const url = await api.blobUrl(`/payments/${p.id}/screenshot`); dialog(`${p.orderCode} · ${inr(p.amount)} · UTR ${p.utr}`, h("img", { src: url, className: "shot", alt: "Payment screenshot" })).addEventListener("close", () => URL.revokeObjectURL(url)); }) : h("small", { className: "muted" }, "No screenshot"),
      p.status === "submitted" && button("Approve", () => confirmDialog("Approve payment?", `Check that ${inr(p.amount)} with UTR ${p.utr} has reached your bank account. The order goes to the shop straight away.`, "Money received", () => api.post(`/payments/${p.id}/review`, { approve: true }).then(done("Payment verified", draw))), "small primary"),
      p.status === "submitted" && button("Reject", () => formDialog("Reject payment", [{ name: "note", label: "Reason (shown to the customer)", required: true }], "Reject", (b) => api.post(`/payments/${p.id}/review`, { approve: false, ...b }).then(done("Payment rejected", draw))), "small danger"))],
  ], rows, "No payments to show"),
});
const refunds = list({
  title: "Refunds", path: "/refunds", statuses: ["pending", "processed", "dismissed"],
  render: (rows, draw) => table([
    ["Order", (r) => [h("b", {}, r.orderCode), h("small", {}, `${r.storeName} · ${r.paymentMethod === "cod" ? "Cash on delivery" : `UPI ${r.paymentStatus}`}`)]], ["Customer", (r) => [r.name || "No name", h("small", {}, r.phone)]],
    ["Reason", (r) => r.reason], ["Status", (r) => [pill(r.status), r.reference && h("small", {}, r.reference)]], ["Amount", (r) => inr(r.amount), true],
    ["", (r) => r.status === "pending" && actions(["processed", "dismissed"].map((s) => button(s === "processed" ? "Mark refunded" : "Dismiss", () => formDialog(s === "processed" ? `Record refund of ${inr(r.amount)}` : "Dismiss refund", [{ name: "reference", label: s === "processed" ? "UTR / reference" : "Reason", required: true, help: s === "processed" ? "Send the money from your UPI app first, then record it here." : "" }], "Save", (b) => api.post(`/refunds/${r.id}/resolve`, { status: s, ...b }).then(done("Refund updated", draw))))))],
  ], rows, "No refunds"),
});

/* ---------- vendors ---------- */
async function editVendor(v, draw) {
  const areas = await api.get("/areas"), state = await stateField(v.stateCode, "From the GSTIN or pincode");
  formDialog(`Edit ${v.storeName}`, [
    { name: "storeName", label: "Shop name", value: v.storeName, required: true }, { name: "address", label: "Store address", value: v.address, required: true }, { name: "pincode", label: "Pincode", value: v.pincode, required: true },
    { name: "gstin", label: "GSTIN", value: v.gstin, help: "We check that the number is well-formed. Look up the name and status at services.gst.gov.in > Search Taxpayer." },
    { name: "gstScheme", label: "GST scheme", type: "select", value: v.gstScheme, options: [["regular", "Regular (charges GST)"], ["composition", "Composition (does not charge GST)"]], help: "Only matters with a GSTIN." },
    { name: "gstEnrolment", label: "GST enrolment number", value: v.gstEnrolment, help: "Only for a shop without a GSTIN. The shop gets it on the GST portal with its PAN." }, state,
    { name: "lat", label: "Latitude", type: "decimal", value: v.lat }, { name: "lng", label: "Longitude", type: "decimal", value: v.lng },
    { name: "commissionBps", label: "Commission %", type: "percent", value: v.commissionBps, help: "Leave empty to use the global rate. Applies to new orders only." },
    { name: "areaIds", label: "Delivers to", type: "checks", value: v.areaIds, options: areas.map((a) => [a.id, `${a.name} (${a.pincode})`]) },
  ], "Save", (b) => api.put(`/vendors/${v.id}`, b).then(done("Vendor saved", draw)));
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
      ["Shop", (v) => [h("b", {}, v.storeName), v.isPlatformStore && [" ", pill("open", "My store")], h("small", {}, `${v.ownerName} · ${v.phone}`), h("small", {}, `${v.address}, ${v.pincode}`), v.gstin && h("small", {}, `GSTIN ${v.gstin}${v.gstScheme === "composition" ? " (composition)" : ""}`), v.gstEnrolment && h("small", {}, `GST enrolment ${v.gstEnrolment}`), v.fssai && h("small", {}, `FSSAI ${v.fssai}`), v.payoutUpi && h("small", {}, `UPI ${v.payoutUpi}`)]],
      ["Status", (v) => [pill(v.status), v.statusNote && h("small", {}, v.statusNote), h("small", {}, `${v.products} products, ${v.areaIds.length} areas`)]],
      ["Commission", (v) => v.commissionBps == null ? "Global" : pct(v.commissionBps)], ["Sales", (v) => inr(v.sales), true], ["My commission", (v) => inr(v.commission), true], ["Earnings", (v) => inr(v.earnings), true],
      ["Balance", (v) => [inr(Math.abs(v.balance)), v.balance !== 0 && h("small", {}, v.balance > 0 ? "you owe" : "owes you")], true],
      ["", (v) => actions(
        v.status !== "approved" && button("Approve", set(v, "approved"), "small primary"), v.status === "pending" && button("Reject", set(v, "rejected", "Reject vendor", true), "small danger"),
        button("Edit", () => editVendor(v, draw)), button("Ledger", () => ledger(v)),
        v.balance !== 0 && button("Settle", () => formDialog(v.balance > 0 ? `Record payout to ${v.storeName}` : `Record payment from ${v.storeName}`, [{ name: "amount", label: "Amount (₹)", type: "money", value: Math.abs(v.balance), required: true }, { name: "note", label: "UTR / reference", required: true, help: "Move the money first, then record it here." }], "Save", (b) => api.post(`/vendors/${v.id}/settle`, b).then(done("Settlement recorded", draw)))),
        v.status === "approved" && !v.isPlatformStore && button("Suspend", set(v, "suspended", "Suspend vendor", true), "small danger"))],
    ], rows, "No vendors found");
  },
});

/* ---------- catalogue ---------- */
const products = list({
  title: "Products", path: "/products", search: "Product or shop",
  render: (rows, draw) => table([
    ["", (p) => p.imageUrl && h("img", { src: p.imageUrl, alt: "" })], ["Product", (p) => [h("b", {}, p.name), h("small", {}, `${p.unit} · ${p.categoryName}`)]], ["Shop", (p) => p.storeName],
    ["Status", (p) => p.isBlocked ? pill("blocked") : p.isActive ? pill("active") : pill("hidden")], ["Price", (p) => [inr(p.price), p.price < p.mrp && h("small", {}, `MRP ${inr(p.mrp)}`)], true], ["GST", (p) => p.gstBps == null ? "Not set" : [pct(p.gstBps), h("small", {}, p.hsn && `HSN ${p.hsn}`)], true], ["Stock", (p) => p.stock, true],
    ["", (p) => actions(
      button("Edit", async () => { const cats = await api.get("/categories"), { gstRates } = await api.get("/settings"); formDialog(`Edit ${p.name}`, [
        { name: "name", label: "Name", value: p.name, required: true }, { name: "categoryId", label: "Category", type: "select", numeric: true, value: p.categoryId, options: cats.map((c) => [c.id, c.name]) }, { name: "unit", label: "Unit / size", value: p.unit, required: true },
        { name: "mrp", label: "MRP (₹)", type: "money", value: p.mrp, required: true }, { name: "price", label: "Selling price (₹)", type: "money", value: p.price, required: true }, { name: "stock", label: "Stock", type: "number", value: p.stock, required: true },
        { name: "hsn", label: "HSN code", value: p.hsn, help: "4, 6 or 8 digits" }, { name: "gstBps", label: "GST rate (the price includes it)", type: "select", value: p.gstBps ?? "", options: [["", "Not set"], ...[...new Set([...gstRates, ...(p.gstBps == null ? [] : [p.gstBps])])].map((r) => [r, pct(r)])] },
        { name: "description", label: "Description", type: "textarea", value: p.description }, { name: "imageUrl", label: "Image", type: "image", value: p.imageUrl }, { name: "isActive", label: "Visible to customers", type: "check", value: p.isActive },
      ], "Save", (b) => api.put(`/products/${p.id}`, { ...b, gstBps: b.gstBps === "" ? null : Number(b.gstBps) }).then(done("Product saved", draw))); }),
      button(p.isBlocked ? "Unblock" : "Block", () => api.post(`/products/${p.id}/block`, { blocked: !p.isBlocked }).then(done(p.isBlocked ? "Product unblocked" : "Product blocked", draw))),
      button("Delete", () => confirmDialog("Delete product?", `${p.name} will be removed from ${p.storeName}. Past orders are kept.`, "Delete", () => api.del(`/products/${p.id}`).then(done("Product deleted", draw))), "small danger"))],
  ], rows, "No products found"),
});
const simple = ({ title, path, one, fields, columns }) => async (reload) => {
  const rows = await api.get(path);
  const edit = async (r) => formDialog(r ? `Edit ${r.name}` : `Add ${one}`, await fields(r ?? {}), "Save", (b) => (r ? api.put(`${path}/${r.id}`, b) : api.post(path, b)).then(done("Saved", reload)));
  return [head(title, button(`Add ${one}`, () => edit(), "primary")), table([...columns, ["", (r) => actions(button("Edit", () => edit(r)),
    button("Delete", () => confirmDialog(`Delete ${r.name}?`, "This cannot be undone.", "Delete", () => api.del(`${path}/${r.id}`).then(done("Deleted", reload))), "small danger"))]], rows, `No ${title.toLowerCase()} yet`)];
};
const active = { name: "isActive", label: "Active", type: "check" };
const categories = simple({
  title: "Categories", path: "/categories", one: "category",
  fields: (c) => [{ name: "name", label: "Name", value: c.name, required: true }, { name: "imageUrl", label: "Image", type: "image", value: c.imageUrl }, { name: "sortOrder", label: "Position", type: "number", value: c.sortOrder ?? 0, required: true, help: "Lower numbers come first" }, { ...active, value: c.isActive ?? true }],
  columns: [["", (c) => c.imageUrl && h("img", { src: c.imageUrl, alt: "" })], ["Category", (c) => h("b", {}, c.name)], ["Status", (c) => pill(c.isActive ? "active" : "hidden")], ["Products", (c) => c.products, true], ["Position", (c) => c.sortOrder, true]],
});
const areas = simple({
  title: "Delivery areas", path: "/areas", one: "area",
  fields: async (a) => [{ name: "name", label: "Area name", value: a.name, required: true }, { name: "city", label: "City", value: a.city, required: true }, { name: "pincode", label: "Pincode", value: a.pincode, required: true }, await stateField(a.stateCode, "From the pincode"), { name: "deliveryFee", label: "Delivery fee (₹)", type: "money", value: a.deliveryFee ?? 2500, required: true },
    { name: "freeAbove", label: "Free delivery above (₹)", type: "money", value: a.freeAbove, help: "Leave empty to always charge" }, { name: "minOrder", label: "Minimum order (₹)", type: "money", value: a.minOrder ?? 0, required: true }, { name: "etaMinutes", label: "Delivery time (minutes)", type: "number", value: a.etaMinutes ?? 20, required: true }, { ...active, value: a.isActive ?? true }],
  columns: [["Area", (a) => [h("b", {}, a.name), h("small", {}, `${a.city} ${a.pincode}`)]], ["Status", (a) => pill(a.isActive ? "active" : "hidden")], ["Shops", (a) => a.vendors, true], ["Fee", (a) => inr(a.deliveryFee), true], ["Free above", (a) => a.freeAbove == null ? "Never" : inr(a.freeAbove), true], ["Min order", (a) => inr(a.minOrder), true], ["Time", (a) => `${a.etaMinutes} min`, true]],
});

const customers = list({
  title: "Customers", path: "/customers", search: "Name, mobile or email",
  render: (rows, draw) => table([["Customer", (u) => [h("b", {}, u.name || "No name"), h("small", {}, u.email), !u.canLogIn && h("small", {}, "Can't log in: no confirmed email")]], ["Mobile", (u) => u.phone], ["Joined", (u) => when(u.createdAt)], ["Status", (u) => [pill(u.isBlocked ? "blocked" : "active"), u.isVendor && [" ", pill("", "Vendor")]]], ["Orders", (u) => u.orders, true],
    ["", (u) => actions(button("Login email", () => formDialog(`Login email for ${u.name || u.phone}`, [{ name: "email", label: "Email (check that it is really theirs)", type: "email", value: u.email, required: true }], "Save", (b) => api.post(`/customers/${u.id}/email`, b).then(done("Email saved. They can now use Forgot password.", draw)))), button(u.isBlocked ? "Unblock" : "Block", () => confirmDialog(u.isBlocked ? "Unblock customer?" : "Block customer?", u.isBlocked ? "They can log in and order again." : `They are signed out and cannot log in.${u.isVendor ? " They also can't manage their shop." : ""}`, u.isBlocked ? "Unblock" : "Block", () => api.post(`/customers/${u.id}/block`, { blocked: !u.isBlocked }).then(done("Customer updated", draw))), u.isBlocked ? "small" : "small danger"))]], rows, "No customers found"),
});

async function settings(reload) {
  const s = await api.get("/settings");
  return [head("Settings"), h("div", { className: "card" }, formEl([
    { name: "commissionBps", label: "Global commission %", type: "percent", value: s.commissionBps, required: true, help: "Used for every vendor without their own rate. Changes apply to new orders only." },
    { name: "upiId", label: "Your UPI ID", value: s.upiId, help: "Customers pay this ID. UPI stays unavailable in the app until it is set." }, { name: "upiName", label: "Name shown in UPI apps", value: s.upiName, required: true },
    { name: "upiQrUrl", label: "Your own QR image (optional)", type: "image", value: s.upiQrUrl, help: "If empty, each order gets a QR code with the exact amount filled in (recommended)." },
    { name: "upiEnabled", label: "Accept UPI", type: "check", value: s.upiEnabled }, { name: "codEnabled", label: "Accept cash on delivery", type: "check", value: s.codEnabled },
    { name: "codCollector", label: "Who keeps the cash on COD orders?", type: "select", value: s.codCollector, options: [["vendor", "The shop delivers and keeps the cash (owes you commission + delivery fee)"], ["platform", "You collect the cash (you owe the shop its earning)"]] },
    { name: "paymentWindowMinutes", label: "Minutes to pay before a UPI order is cancelled", type: "number", value: s.paymentWindowMinutes, required: true }, { name: "supportPhone", label: "Support mobile (shown to customers)", value: s.supportPhone },
    { name: "businessName", label: "Your legal business name", value: s.businessName, help: "Printed on your bill for the delivery fee. Your own shop's goods use the GSTIN in Vendors > your store > Edit." },
    { name: "businessAddress", label: "Your business address", type: "textarea", value: s.businessAddress },
    { name: "businessGstin", label: "Your GSTIN", value: s.businessGstin, help: "Leave empty if you are not registered. The bill then shows no GST." },
    { name: "deliveryGstBps", label: "GST % included in the delivery fee", type: "percent", value: s.deliveryGstBps, help: "Ask your CA for the current rate." }, { name: "deliverySac", label: "SAC code for delivery", value: s.deliverySac, required: true },
    { name: "gstRates", label: "GST rates vendors can choose (%)", value: s.gstRates.map((r) => r / 100).join(", "), required: true, help: "Separate with commas. If the law changes a rate, change it here and then on the products." },
  ], "Save settings", (b) => api.put("/settings", { ...b, gstRates: b.gstRates.split(",").filter((x) => x.trim()).map((x) => Math.round(Number(x) * 100)) }).then(done("Settings saved", reload))))];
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

export const pages = { dashboard: ["Dashboard", dashboard], orders: ["Orders", orders], payments: ["Payments", payments, "paymentsToVerify"], refunds: ["Refunds", refunds, "refundsPending"], vendors: ["Vendors", vendors, "vendorsPending"], products: ["Products", products], categories: ["Categories", categories], areas: ["Delivery areas", areas], customers: ["Customers", customers], email: ["Email", email], settings: ["Settings", settings] };

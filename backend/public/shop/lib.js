// Small toolkit of the customer website: texts, page builder (text is never read as HTML), server, cart and dialogs.

/* ---------- language: English in the code, the app's own translations in hindi.js (npm run hindi) ---------- */
const read = (k) => { try { return JSON.parse(localStorage.getItem(`sukoon_${k}`)); } catch { return null; } };
const write = (k, v) => { try { v == null ? localStorage.removeItem(`sukoon_${k}`) : localStorage.setItem(`sukoon_${k}`, JSON.stringify(v)); } catch { /* private mode: kept until the page closes */ } };
export const lang = { hindi: read("lang") === "hi" };
let words = {}, patterns = [];
const known = new Map();
export async function loadLanguage() {
  if (!lang.hindi) return;
  words = (await import("./hindi.js")).HINDI;
  const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  patterns = Object.entries(words).filter(([en]) => en.includes("{}")).map(([en, hi]) => [new RegExp(`^${en.split("{}").map(quote).join("([\\s\\S]+?)")}$`), hi]);
  document.documentElement.lang = "hi";
}
export function setHindi(on) { write("lang", on ? "hi" : "en"); location.reload(); }
export function tr(text) {
  if (!lang.hindi || !/[a-z]/i.test(text)) return text;
  if (!known.has(text)) { if (known.size > 1500) known.clear(); known.set(text, find(text)); }
  return known.get(text);
}
function find(text) {
  const t = text.trim();
  if (!/[a-z]/i.test(t)) return text;
  const put = (hi) => text.replace(t, () => hi);
  if (Object.hasOwn(words, t)) return put(words[t]);
  for (const [re, hi] of patterns) {
    const m = re.exec(t);
    if (m) { let n = 1; return put(hi.replace(/\{(\d?)\}/g, (_, i) => find(m[i ? +i : n++]))); }
  }
  return t.includes(" · ") ? put(t.split(" · ").map(find).join(" · ")) : text;
}

/* ---------- building the page ---------- */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (let [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (["placeholder", "aria-label", "alt", "title"].includes(k)) v = tr(v);
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== "list" && k !== "style") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false).map((k) => (k instanceof Node ? k : tr(String(k)))));
  return el;
}
export const div = (className, ...kids) => h("div", { className }, kids);
export const panel = (...kids) => h("section", { className: "panel" }, kids);
export const muted = (...kids) => h("p", { className: "muted" }, kids);
export const link = (href, ...kids) => h("a", { href }, kids);
const PATHS = {
  back: "M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z", home: "M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z", menu: "M3 18h18v-2H3zm0-5h18v-2H3zm0-7v2h18V6z", list: "M3 13h2v-2H3zm0 4h2v-2H3zm0-8h2V7H3zm4 4h14v-2H7zm0 4h14v-2H7zM7 7v2h14V7z",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4z", bell: "M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2zm6-6v-5c0-3.1-1.6-5.6-4.5-6.3V4a1.5 1.5 0 0 0-3 0v.7C7.6 5.4 6 7.9 6 11v5l-2 2v1h16v-1z",
  heart: "m12 21.4-1.5-1.4C5.4 15.4 2 12.3 2 8.5 2 5.4 4.4 3 7.5 3c1.7 0 3.4.8 4.5 2.1C13.1 3.8 14.8 3 16.5 3 19.6 3 22 5.4 22 8.5c0 3.8-3.4 6.9-8.6 11.5z", place: "M12 2a7 7 0 0 0-7 7c0 5.3 7 13 7 13s7-7.7 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z",
  search: "M15.5 14h-.8l-.3-.3a6.5 6.5 0 1 0-.7.7l.3.3v.8l5 5 1.5-1.5zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z",
};
export function icon(name) {
  const NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg"), p = document.createElementNS(NS, "path");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.setAttribute("class", "icon"); p.setAttribute("d", PATHS[name]); s.append(p);
  return s;
}
let timer;
export function toast(text) { const t = document.getElementById("toast"); t.textContent = tr(text); t.className = "on"; clearTimeout(timer); timer = setTimeout(() => (t.className = ""), 4000); }
/** Cannot be pressed twice while it works. A failure is shown in words. */
export const button = (text, onclick, className = "", props = {}) => {
  const b = h("button", { type: "button", className: `btn ${className}`, ...props }, text);
  b.addEventListener("click", async (e) => { e.preventDefault(); e.stopPropagation(); const was = b.disabled; b.disabled = true; try { await onclick(); } catch (x) { toast(x.message); } finally { b.disabled = was; } });
  return b;
};
/** kind: an input type, or "area". Reads its value with .value on the returned element's `input`. */
export function field(label, { kind = "text", help, ...props } = {}) {
  const input = kind === "area" ? h("textarea", { rows: 3, ...props }) : h("input", { type: kind, ...props });
  const el = h("label", { className: "field" }, h("span", {}, label), input, help && h("small", {}, help));
  el.input = input;
  return el;
}
export const digits = (max) => ({ inputMode: "numeric", maxLength: max, pattern: `[0-9]{${max}}` });
/** Fields and one big button. `work` gets the values by name. */
export function form(fields, submit, work, ...after) {
  const message = h("p", { className: "error", role: "alert" }), go = h("button", { type: "submit", className: "btn primary wide" }, submit);
  return h("form", { onsubmit: async (e) => {
    e.preventDefault(); if (go.disabled) return;
    go.disabled = true; message.textContent = "";
    try { await work(Object.fromEntries(new FormData(e.target)), e.target); } catch (x) { message.textContent = tr(x.message); } finally { go.disabled = false; }
  } }, fields, message, go, after);
}
export function choices(name, options, value, onchange) {
  return h("div", { className: "choices", role: "radiogroup" }, options.map(([v, label, help]) => h("label", { className: "choice" }, h("input", { type: "radio", name, value: v, checked: v === value, required: true, onchange: () => onchange?.(v) }), h("span", {}, label, help && h("small", {}, help)))));
}
export function dialog(title, ...content) {
  const d = h("dialog", { "aria-label": title }, h("h2", {}, title), content, h("button", { type: "button", className: "btn wide", onclick: () => d.close() }, "Go back"));
  d.addEventListener("close", () => d.remove());
  document.body.append(d); d.showModal();
  return d;
}
export const confirmDialog = (title, body, yes, work) => { const d = dialog(title, h("p", {}, body), button(yes, async () => { await work(); d.close(); }, "danger wide")); };

/* ---------- money and time ---------- */
export const rs = (p) => (p < 0 ? "-" : "") + "₹" + (Math.abs(p) / 100).toLocaleString("en-IN", { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });
const clean = (s) => s.replace(/\b(am|pm)\b/, (x) => x.toUpperCase()).replaceAll("\u202f", " ");
export const when = (iso) => clean(new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }));
export const clock = (iso) => clean(new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }));
export const day = (d) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
export const slotText = (a, b) => `${when(a)} – ${clock(b)}`;

/* ---------- the server ---------- */
export class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
export const session = { get token() { return read("token"); }, set token(t) { write("token", t); } };
async function request(method, path, body) {
  const isForm = body instanceof FormData, token = session.token;
  let r;
  try {
    r = await fetch(`/api/v1${path}`, { method, body: isForm ? body : body && JSON.stringify(body), headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && !isForm && { "content-type": "application/json" }) } });
  } catch { throw new ApiError(0, "offline", "Can't connect. Check your internet and try again."); }
  if (r.ok) return r;
  const e = (await r.json().catch(() => null))?.error;
  if (r.status === 401 && token && session.token === token) { logout(); location.hash = "#/login"; }
  throw new ApiError(r.status, e?.code, e?.message ?? "Something went wrong. Please try again.");
}
export const api = {
  get: async (p) => (await request("GET", p)).json(), post: async (p, b = {}) => (await request("POST", p, b)).json(), put: async (p, b = {}) => (await request("PUT", p, b)).json(),
  patch: async (p, b) => (await request("PATCH", p, b)).json(), del: async (p) => (await request("DELETE", p)).json(), picture: async (p) => URL.createObjectURL(await (await request("GET", p)).blob()),
};

/* ---------- cart and place, kept in this browser. The server prices every order again. ---------- */
export const store = {
  cart: new Map((read("cart") ?? []).map((l) => [l.product.id, l])), place: read("place"), marks: { wished: [], waiting: [] }, listeners: new Set(),
  qty(id) { return this.cart.get(id)?.qty ?? 0; },
  setQty(product, qty) { qty > 0 ? this.cart.set(product.id, { product, qty: Math.min(qty, product.maxPerCustomer ?? 50) }) : this.cart.delete(product.id); this.save(); },
  clearCart() { this.cart.clear(); this.save(); },
  save() { write("cart", [...this.cart.values()]); this.listeners.forEach((f) => f()); },
  setPlace(p) { this.place = p; write("place", p); },
  items() { return [...this.cart.values()].map((l) => ({ productId: l.product.id, qty: l.qty })); },
  async loadMarks() { if (session.token) this.marks = await api.get("/me/marks").catch(() => this.marks); },
};
/** The next person at this browser must not see this cart or address. */
export function logout() { session.token = null; store.clearCart(); store.setPlace(null); store.marks = { wished: [], waiting: [] }; }
export const at = (extra = {}) => {
  const p = store.place, q = new URLSearchParams({ pincode: p.pincode, ...(p.lat != null && { lat: p.lat, lng: p.lng }) });
  for (const [k, v] of Object.entries(extra)) if (v !== "" && v != null && v !== false) q.set(k, v);
  return q;
};
/** Works in every browser, also without https. */
export const newKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
/** Safari only lets a new tab open during the tap itself, so it opens empty and is filled when the address is known. */
export async function openLater(address) {
  const tab = window.open("", "_blank");
  try { const url = await address(); if (tab) tab.location.href = url; else location.href = url; } catch (e) { tab?.close(); throw e; }
}

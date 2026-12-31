// Small shared toolkit: DOM builder (text is never parsed as HTML), API client, table, dialogs and forms.
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== "list") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false).map((k) => (k instanceof Node ? k : String(k))));
  return el;
}

const KEY = "sukoon_admin";
export const session = {
  get: () => sessionStorage.getItem(KEY),
  set: (t) => (t ? sessionStorage.setItem(KEY, t) : sessionStorage.removeItem(KEY)),
};
/** Who is logged in. The server decides what they may do; this only hides what would be refused. */
export const me = {};
export const may = (role) => me.role === "owner" || me.role === role;
async function request(method, path, body) {
  const form = body instanceof FormData;
  let r;
  try {
    r = await fetch(`/api/v1/admin${path}`, {
      method, body: form ? body : body && JSON.stringify(body),
      headers: { ...(session.get() && { authorization: `Bearer ${session.get()}` }), ...(body && !form && { "content-type": "application/json" }) },
    });
  } catch { throw new Error("Cannot reach the server. Check your connection."); }
  if (r.ok) return r;
  const message = (await r.json().catch(() => null))?.error?.message ?? "Something went wrong";
  if (r.status === 401 && session.get()) { session.set(null); location.reload(); }
  throw new Error(message);
}
export const api = {
  get: async (p) => (await request("GET", p)).json(),
  post: async (p, b = {}) => (await request("POST", p, b)).json(),
  put: async (p, b) => (await request("PUT", p, b)).json(),
  del: async (p) => (await request("DELETE", p)).json(),
  blobUrl: async (p) => URL.createObjectURL(await (await request("GET", p)).blob()),
};

export const inr = (paise) => (paise < 0 ? "-" : "") + "₹" + (Math.abs(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });
/** A link click instead of window.open, so it also works inside the admin app. */
export const openFile = (href) => h("a", { href, target: "_blank", rel: "noopener" }).click();
export const pct = (bps) => `${bps / 100}%`;
export const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
const NAMES = { owner: "Owner", accounts: "Accounts", orders: "Orders", range_fee: "Long-distance charge", range_fee_gst: "GST on long-distance charge" };
export const label = (s) => { if (NAMES[s]) return NAMES[s]; const t = String(s).replaceAll("_", " "); return t[0].toUpperCase() + t.slice(1); };
const GOOD = ["approved", "delivered", "verified", "processed", "active", "open", "solved"], BAD = ["rejected", "cancelled", "suspended", "blocked", "refunded", "hidden", "declined"], WAIT = ["pending", "offered", "submitted", "awaiting", "awaiting_payment", "placed", "late"];
export const pill = (s, text) => h("span", { className: `pill ${GOOD.includes(s) ? "good" : BAD.includes(s) ? "bad" : WAIT.includes(s) ? "wait" : ""}` }, text ?? label(s));

let timer;
export function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.className = "on"; clearTimeout(timer); timer = setTimeout(() => (t.className = ""), 3500);
}
export const button = (text, onclick, cls = "small") => {
  const b = h("button", { type: "button", className: `btn ${cls}` }, text);
  b.addEventListener("click", async () => { b.disabled = true; try { await onclick(); } catch (e) { toast(e.message); } finally { b.disabled = false; } });
  return b;
};

/** columns: [heading, cell(row), isNumber?] */
export function table(columns, rows, empty = "Nothing here yet") {
  if (!rows.length) return h("div", { className: "scroll empty" }, empty);
  return h("div", { className: "scroll" }, h("table", {},
    h("thead", {}, h("tr", {}, columns.map(([t, , n]) => h("th", { className: n ? "num" : "", scope: "col" }, t)))),
    h("tbody", {}, rows.map((r) => h("tr", {}, columns.map(([t, cell, n]) => h("td", { className: n ? "num" : "", "data-label": t || null }, h("div", {}, cell(r)))))))));
}
export const actions = (...b) => h("div", { className: "actions" }, b);

export function dialog(title, ...content) {
  const d = h("dialog", { "aria-label": title }, h("div", { className: "body" }, h("h2", {}, title), content, h("div", { className: "foot" }, button("Close", () => d.close(), ""))));
  d.addEventListener("close", () => d.remove());
  document.body.append(d); d.showModal();
  return d;
}

function control(f) {
  const v = f.value;
  if (f.type === "select") return h("select", { name: f.name }, f.options.map(([val, text]) => h("option", { value: val, selected: String(val) === String(v) }, text)));
  if (f.type === "textarea") return h("textarea", { name: f.name, rows: 3, value: v ?? "" });
  if (f.type === "check") return h("input", { type: "checkbox", name: f.name, checked: !!v });
  if (f.type === "checks") return h("div", { className: "checks" }, f.options.length ? f.options.map(([val, text]) => h("label", {}, h("input", { type: "checkbox", name: f.name, value: val, checked: v.includes(val) }), " ", text)) : "None yet");
  if (f.type === "file") return h("input", { type: "file", name: f.name, accept: f.accept, required: f.required });
  if (f.type === "image") return h("div", {}, v && h("img", { src: v, alt: "", className: "preview" }), h("input", { type: "file", name: f.name, accept: "image/png,image/jpeg,image/webp" }), v && h("label", {}, h("input", { type: "checkbox", name: `${f.name}__clear` }), " Remove image"));
  const scaled = f.type === "money" || f.type === "percent", numeric = scaled || f.type === "number" || f.type === "decimal";
  return h("input", { type: numeric ? "number" : f.type ?? "text", name: f.name, step: scaled ? "0.01" : f.type === "decimal" ? "any" : numeric ? "1" : null, min: numeric && f.type !== "decimal" ? "0" : null, max: f.max, required: f.required, autocomplete: f.type === "password" ? "new-password" : "off", placeholder: f.placeholder, value: v == null ? "" : scaled ? v / 100 : v });
}
async function read(form, f) {
  const el = form.elements[f.name];
  if (f.type === "check") return el.checked;
  if (f.type === "checks") return [...form.querySelectorAll(`[name="${f.name}"]:checked`)].map((c) => Number(c.value));
  if (f.type === "file") return el.files[0] ? el.files[0].text() : "";
  if (f.type === "image") {
    if (!el.files[0]) return form.elements[`${f.name}__clear`]?.checked ? null : f.value ?? null;
    const fd = new FormData(); fd.set("image", el.files[0]); return (await api.post("/uploads", fd)).url;
  }
  if (["money", "percent"].includes(f.type)) return el.value === "" ? null : Math.round(Number(el.value) * 100);
  if (["number", "decimal"].includes(f.type)) return el.value === "" ? null : Number(el.value);
  if (f.type === "select" && f.numeric) return Number(el.value);
  return el.value;
}
/** Money fields show rupees and submit paise; percent fields show % and submit basis points. */
export function formEl(fields, submitText, onsubmit, cancel) {
  const err = h("p", { className: "error", role: "alert" }), go = h("button", { className: "btn primary" }, submitText);
  const form = h("form", {}, fields.map((f) => h(f.type === "checks" ? "div" : "label", { className: `field ${f.type === "check" ? "check" : ""}` },
    f.type === "check" ? [control(f), h("span", {}, f.label)] : [h("span", {}, f.label), control(f)], f.help && h("small", {}, f.help))),
    err, h("div", { className: "foot" }, cancel && h("button", { type: "button", className: "btn", onclick: cancel }, "Cancel"), go));
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); err.textContent = ""; go.disabled = true;
    try { const out = {}; for (const f of fields) out[f.name] = await read(form, f); await onsubmit(out); }
    catch (x) { err.textContent = x.message; err.scrollIntoView({ block: "center" }); } finally { go.disabled = false; }
  });
  form.values = async () => { const out = {}; for (const f of fields) out[f.name] = await read(form, f); return out; };
  return form;
}
export function formDialog(title, fields, submitText, onsubmit) {
  const d = h("dialog", { "aria-label": title });
  const form = formEl(fields, submitText, async (v) => { await onsubmit(v); d.close(); }, () => d.close());
  form.prepend(h("h2", {}, title)); d.append(form);
  d.addEventListener("close", () => d.remove()); document.body.append(d); d.showModal();
}
export const confirmDialog = (title, text, yes, fn) => { formDialog(title, [], yes, fn); document.querySelector("dialog:last-of-type h2").after(h("p", {}, text)); };

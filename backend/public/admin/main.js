import { api, button, dialog, formEl, h, me, session, toast } from "./lib.js";
import { GROUPS, myPages, passwordForm } from "./pages.js";

const app = document.getElementById("app");
function login() {
  const form = formEl([{ name: "username", label: "Username", required: true }, { name: "password", label: "Password", type: "password", required: true }], "Log in", async (b) => {
    session.set((await api.post("/login", b)).token); start();
  });
  form.prepend(h("img", { src: "logo.png", alt: "Sukoon Mart", className: "mark" }));
  app.replaceChildren(h("div", { className: "login" }, form));
}
let turn = 0, shown = "";
async function show() {
  if (!session.get()) return login();
  const pages = myPages();
  const mine = ++turn, key = location.hash.slice(1) in pages ? location.hash.slice(1) : "dashboard", main = document.querySelector("main");
  document.querySelectorAll(".side a").forEach((a) => (a.hash === `#${key}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  const tab = document.querySelectorAll(".tabs a"), other = document.querySelector(".tabs button");
  let found = false;
  for (const a of tab) if (a.hash === `#${key}`) { a.setAttribute("aria-current", "page"); found = true; } else a.removeAttribute("aria-current");
  other?.classList.toggle("on", !found);
  document.querySelector(".side [aria-current]")?.scrollIntoView({ block: "nearest" });
  let content;
  try { content = await pages[key][1](show); } catch (e) { content = [h("p", { className: "error" }, e.message)]; }
  if (mine === turn) { main.replaceChildren(...content); if (key !== shown) scrollTo(0, 0); shown = key; }
  counts();
}
/** What needs you soon. Told once, when the number goes up while the panel is open. */
const URGENT = { paymentsToVerify: "A payment is waiting for your check", vendorsPending: "A new shop wants to register", notDelivered: "An order came back undelivered", lateOrders: "A shop is not accepting an order", refundsPending: "A refund is waiting", problemsOpen: "A customer reported a problem" };
let before = null, sound = null;
addEventListener("pointerdown", () => { sound ??= new AudioContext(); }, { once: true }); // browsers only allow sound after a click
function beep() {
  if (!sound) return;
  for (const at of [0, 0.25]) {
    const o = sound.createOscillator(), g = sound.createGain(), t = sound.currentTime + at;
    o.frequency.value = 880; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g).connect(sound.destination); o.start(t); o.stop(t + 0.2);
  }
}
function alertNew(d) {
  const news = before && Object.keys(URGENT).filter((k) => d[k] > (before[k] ?? 0)).map((k) => URGENT[k]);
  before = d;
  const waiting = (d.paymentsToVerify ?? 0) + (d.vendorsPending ?? 0) + (d.lateOrders ?? 0) + (d.notDelivered ?? 0);
  document.title = `${waiting ? `(${waiting}) ` : ""}Sukoon Mart Admin`;
  if (news?.length) { toast(news.join(". ")); beep(); }
}
async function counts() {
  const d = await api.get("/dashboard").catch(() => null);
  if (d) alertNew(d);
  if (d) for (const el of document.querySelectorAll(".count")) fill(el, d);
}
const fill = (el, d) => { const n = el.dataset.key.split(" ").reduce((a, k) => a + (d[k] ?? 0), 0); el.textContent = n; el.hidden = !n; };

/* ---------- finding a page: a list at the side, on a phone a bar at the bottom with the rest under More ---------- */
const badge = (keys) => { const c = h("span", { className: "count", hidden: true }); c.dataset.key = keys; if (before) fill(c, before); return c; };
const groups = () => { const mine = myPages(); return GROUPS.map(([title, keys]) => [title, keys.filter((k) => mine[k])]).filter(([, keys]) => keys.length).map(([title, keys]) => h("div", { className: "group" }, h("h3", {}, title), keys.map((k) => h("a", { href: `#${k}` }, mine[k][0], mine[k][2] && badge(mine[k][2]))))); };
const logOut = () => button("Log out", async () => { await api.post("/logout").catch(() => {}); session.set(null); location.hash = ""; document.querySelector("dialog[open]")?.close(); login(); }, "");
const who = () => h("small", { className: "muted who" }, `Logged in as ${me.name || me.username}`);
const ICON = {
  dashboard: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z", orders: "M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6", payments: "M3 6h18v12H3zM3 10h18M7 15h3", products: "M12 2 21 7v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10",
  refunds: "M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3", problems: "M12 3 2 20h20zM12 10v4M12 17v.5", more: "M4 6h16M4 12h16M4 18h16",
};
function icon(name) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); p.setAttribute("d", ICON[name]); s.append(p);
  return s;
}
/** A dialog, so that the back button of the admin app closes it. */
function menu() {
  const d = dialog("All pages", h("div", { className: "menu" }, groups()), h("div", { className: "menu-end" }, who(), logOut()));
  d.classList.add("sheet");
  for (const a of d.querySelectorAll("a")) { if (a.hash === (location.hash || "#dashboard")) a.setAttribute("aria-current", "page"); a.addEventListener("click", () => d.close()); }
}
function tabs() {
  const mine = myPages(), first = ["dashboard", "orders", "payments", "products", "problems", "refunds"].filter((k) => mine[k]).slice(0, 4);
  const rest = Object.entries(mine).filter(([k, [, , count]]) => count && !first.includes(k)).map(([, [, , count]]) => count).join(" ");
  return h("nav", { className: "tabs", "aria-label": "Most used" }, first.map((k) => h("a", { href: `#${k}` }, icon(k), h("span", {}, k === "dashboard" ? "Home" : mine[k][0]), mine[k][2] && badge(mine[k][2]))),
    h("button", { type: "button", onclick: menu, "aria-haspopup": "dialog" }, icon("more"), h("span", {}, "More"), rest && badge(rest)));
}
async function start() {
  try { Object.assign(me, await api.get("/me")); }
  catch (e) { app.replaceChildren(h("div", { className: "login" }, h("div", {}, h("p", { className: "error" }, e.message), button("Try again", start, "primary")))); return; }
  if (me.mustChangePassword) {
    const form = passwordForm(start);
    form.prepend(h("h2", {}, "Choose your own password"), h("p", { className: "muted" }, "Someone else gave you this one. Pick a password only you know."));
    app.replaceChildren(h("div", { className: "login" }, form));
    return;
  }
  app.replaceChildren(h("div", { className: "shell" }, h("nav", { className: "side", "aria-label": "Main" }, h("img", { src: "logo.png", alt: "Sukoon Mart" }), groups(), who(), logOut()), h("main", {}), tabs()));
  show();
}
addEventListener("hashchange", () => document.querySelector("main") && show());
setInterval(() => session.get() && !me.mustChangePassword && counts(), 30000);
session.get() ? start() : login();

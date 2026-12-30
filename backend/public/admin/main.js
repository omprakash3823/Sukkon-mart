import { api, button, formEl, h, me, session, toast } from "./lib.js";
import { myPages, passwordForm } from "./pages.js";

const app = document.getElementById("app");
function login() {
  const form = formEl([{ name: "username", label: "Username", required: true }, { name: "password", label: "Password", type: "password", required: true }], "Log in", async (b) => {
    session.set((await api.post("/login", b)).token); start();
  });
  form.prepend(h("img", { src: "logo.png", alt: "Sukoon Mart", className: "mark" }));
  app.replaceChildren(h("div", { className: "login" }, form));
}
let turn = 0;
async function show() {
  if (!session.get()) return login();
  const pages = myPages();
  const mine = ++turn, key = location.hash.slice(1) in pages ? location.hash.slice(1) : "dashboard", main = document.querySelector("main");
  document.querySelectorAll(".side a").forEach((a) => (a.hash === `#${key}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  document.querySelector(".side [aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  let content;
  try { content = await pages[key][1](show); } catch (e) { content = [h("p", { className: "error" }, e.message)]; }
  if (mine === turn) main.replaceChildren(...content);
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
  if (d) for (const el of document.querySelectorAll(".count")) { el.textContent = d[el.dataset.key]; el.hidden = !d[el.dataset.key]; }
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
  app.replaceChildren(h("div", { className: "shell" }, h("nav", { className: "side", "aria-label": "Main" }, h("img", { src: "logo.png", alt: "Sukoon Mart" }),
    Object.entries(myPages()).map(([k, [name, , count]]) => { const a = h("a", { href: `#${k}` }, name); if (count) { const c = h("span", { className: "count", hidden: true }); c.dataset.key = count; a.append(c); } return a; }),
    h("small", { className: "muted who" }, `Logged in as ${me.name || me.username}`), button("Log out", async () => { await api.post("/logout").catch(() => {}); session.set(null); location.hash = ""; login(); }, "")), h("main", {})));
  show();
}
addEventListener("hashchange", () => document.querySelector("main") && show());
setInterval(() => session.get() && !me.mustChangePassword && counts(), 30000);
session.get() ? start() : login();

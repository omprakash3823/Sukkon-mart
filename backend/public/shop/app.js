// Which page belongs to which address, and the frame around it.
import { api, button, div, h, icon, link, loadLanguage, muted, panel, rs, session, store, tr } from "./lib.js";
import { cartPage, categoryPage, homePage, payPage, productPage, searchPage, wishlistPage } from "./shop.js";
import { addressesPage, addressPage, forgotPage, locationPage, loginPage, newsPage, orderPage, ordersPage, profilePage, signupPage, walletPage } from "./account.js";

const ROUTES = [["", homePage], ["category/:id", categoryPage], ["search", searchPage], ["product/:id", productPage], ["wishlist", wishlistPage], ["cart", cartPage], ["pay/:id", payPage], ["login", loginPage], ["signup", signupPage], ["forgot", forgotPage],
  ["location", locationPage], ["addresses", addressesPage], ["address/:id", addressPage], ["orders", ordersPage], ["order/:id", orderPage], ["news", newsPage], ["wallet", walletPage], ["profile", profilePage]];
const NO_PLACE = ["location", "login", "signup", "forgot", "profile", "orders", "order/:id", "pay/:id", "news", "wallet", "addresses", "address/:id"]; // work before a pincode is chosen
const TABS = [["#/", "home", "Home"], ["#/category/0", "menu", "Categories"], ["#/orders", "list", "Orders"], ["#/profile", "user", "Profile"]];
const el = (id) => document.getElementById(id);

class Elsewhere extends Error {}
export function go(hash, replace = false) { if (location.hash === hash || (hash === "#/" && !location.hash)) return render(); replace ? location.replace(hash) : (location.hash = hash); }
/** Leaves the page that asks for it and comes back after logging in. */
export function needLogin(next = location.hash.slice(2)) { if (!session.token) { go(`#/login?next=${encodeURIComponent(next)}`, true); throw new Elsewhere(); } }
export async function afterLogin() {
  await store.loadMarks();
  const next = new URLSearchParams(location.hash.split("?")[1]).get("next") ?? "";
  if (!store.place) { // the last used address, so nobody types it again on a new phone
    const a = (await api.get("/addresses").catch(() => [])).find((x) => x.serviceable);
    if (a) store.setPlace({ pincode: a.pincode, label: `${a.label} · ${a.line1}`, addressId: a.id, lat: a.lat, lng: a.lng });
  }
  go(`#/${next}`, true);
}

let turn = 0, timers = [];
const live = (mine) => (seconds, work) => { // only while the page can be seen
  let busy = false;
  if (mine === turn) timers.push(setInterval(async () => { if (document.hidden || busy) return; busy = true; try { await work(); } catch { /* the next round tries again */ } finally { busy = false; } }, seconds * 1000));
};
const places = new Map(); // how far each page was scrolled
let current = "";
async function render(keep = false) {
  const mine = ++turn, [path, search] = location.hash.replace(/^#?\/?/, "").split("?"), page = el("page");
  timers.forEach(clearInterval); timers = [];
  document.querySelectorAll("dialog").forEach((d) => d.close());
  let params = {}, name = "", draw = null;
  for (const [pattern, f] of ROUTES) {
    const keys = pattern.split("/"), parts = path.split("/");
    if (keys.length === parts.length && keys.every((k, i) => k[0] === ":" || k === parts[i])) { name = pattern; draw = f; keys.forEach((k, i) => { if (k[0] === ":") params[k.slice(1)] = encodeURIComponent(decodeURIComponent(parts[i])); }); break; }
  }
  if (!store.place && !NO_PLACE.includes(name)) { draw = locationPage; name = "location"; }
  frame(name);
  if (!keep) page.replaceChildren(h("p", { className: "loading", role: "status" }, "Loading…"));
  let content;
  try { content = draw ? await draw(params, new URLSearchParams(search), live(mine)) : panel(h("h1", {}, "This page does not exist"), link("#/", "Home")); }
  catch (e) {
    if (e instanceof Elsewhere) return;
    if (!e.status && !e.code) console.error(e);
    content = panel(h("h1", {}, "That didn't load"), h("p", {}, e.code || e.status ? e.message : "Something went wrong. Please try again."), button("Try again", () => render(), "primary"));
  }
  if (mine !== turn) return;
  const y = keep ? scrollY : places.get(location.hash) ?? 0;
  page.replaceChildren(content);
  const title = page.querySelector("h1")?.textContent;
  document.title = title && name ? `${title} - Sukoon Mart` : "Sukoon Mart";
  scrollTo(0, y);
  if (!keep && current !== location.hash) page.focus({ preventScroll: true });
  current = location.hash;
  page.querySelector("[autofocus]")?.focus();
}
export const refresh = () => render(true);

function frame(name) {
  const home = name === "", tab = TABS.find(([to]) => to === `#/${name.replace(":id", "0")}`);
  el("top").replaceChildren(!home && !tab ? h("button", { type: "button", className: "iconbtn", "aria-label": "Go back", onclick: () => (history.length > 1 ? history.back() : go("#/")) }, icon("back")) : h("a", { href: "#/", className: "brand" }, h("img", { src: "/logo.png", alt: "Sukoon Mart" })),
    h("a", { className: "where", href: session.token ? "#/addresses" : "#/location" }, icon("place"), h("span", {}, store.place?.label ?? "Choose your area")),
    session.token ? h("a", { className: "iconbtn", href: "#/news", "aria-label": "Notifications" }, icon("bell"), h("span", { className: "count", id: "unread", hidden: true })) : h("a", { className: "btn", href: "#/login" }, "Log in"));
  el("tabs").setAttribute("aria-label", tr("Menu"));
  el("tabs").replaceChildren(...TABS.map((t) => h("a", { href: t[0], "aria-current": t === tab ? "page" : null }, icon(t[1]), h("span", {}, t[2]))));
  bar(name); news();
}
let where = "";
function bar(name = where) {
  where = name;
  const n = [...store.cart.values()].reduce((a, l) => a + l.qty, 0), sum = [...store.cart.values()].reduce((a, l) => a + l.qty * l.product.price, 0);
  el("cartbar").replaceChildren(...(n && ["", "category/:id", "search", "product/:id", "wishlist"].includes(name) ? [h("a", { href: "#/cart" }, h("span", {}, n === 1 ? "1 item" : `${n} items`, " · ", rs(sum)), h("b", {}, "View cart"))] : []));
}
async function news() {
  if (!session.token || document.hidden) return;
  const n = (await api.get("/me/notifications/unread").catch(() => null))?.customer, dot = el("unread");
  if (n != null && dot) { dot.hidden = !n; dot.textContent = n > 99 ? "99+" : n; }
}

store.listeners.add(() => bar());
addEventListener("hashchange", () => render());
addEventListener("scroll", () => { if (current === location.hash) places.set(current, scrollY); }, { passive: true });
document.addEventListener("visibilitychange", news);
setInterval(news, 60_000);
history.scrollRestoration = "manual";
const invite = new URLSearchParams(location.search).get("invite"); // a friend's link
if (invite) history.replaceState(null, "", session.token ? "/" : `/#/signup?invite=${encodeURIComponent(invite.slice(0, 12))}`);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
await loadLanguage().catch(() => {});
render();
store.loadMarks();

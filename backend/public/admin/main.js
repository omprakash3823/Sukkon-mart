import { api, button, formEl, h, session } from "./lib.js";
import { pages } from "./pages.js";

const app = document.getElementById("app");
function login() {
  const form = formEl([{ name: "username", label: "Username", required: true }, { name: "password", label: "Password", type: "password", required: true }], "Log in", async (b) => {
    session.set((await api.post("/login", b)).token); start();
  });
  form.prepend(h("img", { src: "logo.png", alt: "", className: "mark" }), h("img", { src: "wordmark.png", alt: "Sukoon Mart", className: "word" }));
  app.replaceChildren(h("div", { className: "login" }, form));
}
let turn = 0;
async function show() {
  if (!session.get()) return login();
  const mine = ++turn, key = location.hash.slice(1) in pages ? location.hash.slice(1) : "dashboard", main = document.querySelector("main");
  document.querySelectorAll(".side a").forEach((a) => (a.hash === `#${key}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  document.querySelector(".side [aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  let content;
  try { content = await pages[key][1](show); } catch (e) { content = [h("p", { className: "error" }, e.message)]; }
  if (mine === turn) main.replaceChildren(...content);
  counts();
}
async function counts() {
  const d = await api.get("/dashboard").catch(() => null);
  if (d) for (const el of document.querySelectorAll(".count")) { el.textContent = d[el.dataset.key]; el.hidden = !d[el.dataset.key]; }
}
function start() {
  app.replaceChildren(h("div", { className: "shell" }, h("nav", { className: "side", "aria-label": "Main" }, h("img", { src: "wordmark.png", alt: "Sukoon Mart" }),
    Object.entries(pages).map(([k, [name, , count]]) => { const a = h("a", { href: `#${k}` }, name); if (count) { const c = h("span", { className: "count", hidden: true }); c.dataset.key = count; a.append(c); } return a; }),
    button("Log out", async () => { await api.post("/logout").catch(() => {}); session.set(null); login(); }, "")), h("main", {})));
  show();
}
addEventListener("hashchange", show);
setInterval(() => session.get() && counts(), 30000);
session.get() ? start() : login();

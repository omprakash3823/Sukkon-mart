// Lets the shop open without internet. Always asks the server first, so a new version is used at once. Never keeps prices, orders or anything personal.
const CACHE = "shop-1";
const mine = (u) => u.origin === location.origin && (u.pathname === "/" || u.pathname.startsWith("/shop/"));
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await clients.claim();
})()));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || !mine(u)) return;
  const key = u.pathname; // the invite code in the address makes no other page
  e.respondWith((async () => {
    try {
      const r = await fetch(e.request);
      if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy))); }
      return r;
    } catch (x) { const old = await caches.match(key); if (old) return old; throw x; }
  })());
});

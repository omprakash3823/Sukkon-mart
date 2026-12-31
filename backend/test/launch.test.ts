import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import pg from "pg";

const base = process.env.TEST_DATABASE_SERVER ?? "postgres://sukoon:sukoon@127.0.0.1:5544";
Object.assign(process.env, {
  NODE_ENV: "test", DATABASE_URL: `${base}/sukoon_test_launch`, UPLOAD_DIR: "./uploads/test", ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "test-password",
  OWNER_PHONE: "9000000001", OWNER_EMAIL: "u9000000001@example.com", MAIL_FROM: "", SMTP_HOST: "", BREVO_API_KEY: "", PUBLIC_URL: "https://shop.example",
});

/* Stand-ins for MSG91 and Razorpay. */
let sms: { mobile: string; otp: string; key: string }[] = [], smsAnswer: object = { type: "success" };
const links = new Map<string, any>(), refundsMade = new Map<string, any>();
let razorpayDown = false, googleDown = false;
const googleAsked: any[] = [], MAPS_KEY = "AIza" + "k".repeat(35);
const pay = (id: string, amount?: number) => { const l = links.get(id); Object.assign(l, { status: "paid", amount_paid: amount ?? l.amount, payments: [{ payment_id: `pay_${id}`, status: "captured" }] }); };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const u = new URL(String(input));
  if (u.host === "control.msg91.com") { sms.push({ mobile: u.searchParams.get("mobile")!, otp: u.searchParams.get("otp")!, key: init.headers.authkey }); return Response.json(smsAnswer); }
  if (u.host === "routes.googleapis.com") {
    if (googleDown) throw new Error("connection refused");
    if (init.headers["x-goog-api-key"] !== MAPS_KEY) return Response.json({ error: { message: "API key not valid" } }, { status: 400 });
    const b = JSON.parse(init.body); googleAsked.push([b.origin.location.latLng, b.destination.location.latLng]);
    return Response.json({ routes: [{ duration: "420s", distanceMeters: 2100, polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" } }] });
  }
  if (u.host !== "api.razorpay.com") return realFetch(input, init);
  if (razorpayDown) throw new Error("connection refused");
  if (init.headers.authorization !== `Basic ${Buffer.from("rzp_test_abcdefgh:right").toString("base64")}`) return Response.json({ error: { description: "Authentication failed" } }, { status: 401 });
  const body = init.body && JSON.parse(init.body), [, , what, id, action] = u.pathname.split("/");
  if (what === "payments" && action === "refund") {
    const k = init.headers["X-Refund-Idempotency"];
    if (!refundsMade.has(k)) refundsMade.set(k, { id: `rfnd_${refundsMade.size + 1}`, payment: id, amount: body.amount });
    return Response.json(refundsMade.get(k));
  }
  if (what === "payments") return Response.json({ items: [] });
  if (init.method === "POST" && !id) {
    const l = { ...body, id: `plink_${links.size + 1}`, short_url: `https://rzp.io/i/${links.size + 1}`, status: "created", amount_paid: 0, payments: null };
    links.set(l.id, l); return Response.json(l);
  }
  const l = links.get(id!);
  if (action === "cancel") { if (l.status !== "created") return Response.json({ error: { description: "Already paid" } }, { status: 400 }); l.status = "cancelled"; }
  return Response.json(l);
}) as typeof fetch;

let server: Server, root: string, mod: typeof import("../src/db.js"), orders: typeof import("../src/services/orders.js"), gateway: typeof import("../src/services/gateway.js");
let admin = "", owner = "", shop = "", cust = "", other = "", shopId = 0, food = 0, soap = 0, chips = 0, bar = 0, addressId = 0, n = 0;
async function call(method: string, p: string, token = "", body?: unknown) {
  const form = body instanceof FormData;
  const r = await realFetch(`${root}/api/v1${p}`, { method, headers: { authorization: `Bearer ${token}`, ...(form ? {} : { "content-type": "application/json" }) }, body: form ? body : body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: r.headers.get("content-type")?.includes("json") ? ((await r.json()) as any) : await r.arrayBuffer() };
}
async function ok(method: string, p: string, token = "", body?: unknown) {
  const r = await call(method, p, token, body);
  assert.ok(r.status < 300, `${method} ${p} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
const code = async (...a: Parameters<typeof call>) => (await call(...a)).body.error?.code;
const person = (phone: string) => ({ name: "Test", phone, email: `u${phone}@example.com`, password: `pass-${phone}` });
async function join(phone: string) {
  const { devCode } = await ok("POST", "/auth/signup/code", "", person(phone));
  return (await ok("POST", "/auth/signup", "", { ...person(phone), code: devCode })).token as string;
}
async function place(paymentMethod: "cod" | "upi" | "online" = "cod", qty = 1) {
  const items = [{ productId: chips, qty }], q = await ok("POST", "/cart/quote", "", { pincode: "110001", items });
  return call("POST", "/orders", cust, { addressId, items, paymentMethod, expectedTotal: q.total, idempotencyKey: `launch-key-${++n}` });
}
const settings = { commissionBps: 1000, upiId: "shop@upi", upiName: "S", codEnabled: true, upiEnabled: true, codCollector: "vendor", paymentWindowMinutes: 30, supportPhone: "" };
const cod = { phoneCheck: "off", maxOpen: null as number | null, maxAmount: null as number | null };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const stock = async () => (await mod.db.one("SELECT stock FROM products WHERE id=$1", [chips]))!.stock;

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  await c.query("DROP DATABASE IF EXISTS sukoon_test_launch WITH (FORCE)");
  await c.query("CREATE DATABASE sukoon_test_launch");
  await c.end();
  mod = await import("../src/db.js"); orders = await import("../src/services/orders.js"); gateway = await import("../src/services/gateway.js");
  await (await import("../src/migrations.js")).runMigrations();
  server = (await import("../src/app.js")).createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  admin = (await ok("POST", "/admin/login", "", { username: "admin", password: "test-password" })).token;
  const o = person("9000000001"), reset = (await ok("POST", "/auth/password/code", "", { email: o.email })).devCode;
  owner = (await ok("POST", "/auth/password", "", { email: o.email, password: o.password, code: reset })).token;
  shop = await join("9000000002"); cust = await join("9111111111"); other = await join("9222222222");
  await ok("POST", "/admin/areas", admin, { name: "CP", city: "Delhi", pincode: "110001", deliveryFee: 2000, freeAbove: null, minOrder: 100, etaMinutes: 15 });
  food = (await ok("POST", "/admin/categories", admin, { name: "Snacks", isFood: true })).id;
  soap = (await ok("POST", "/admin/categories", admin, { name: "Soap" })).id;
  shopId = (await ok("POST", "/vendor/register", shop, { storeName: "Shop", ownerName: "S", address: "y", pincode: "110001", gstEnrolment: "07TESTENROL0001" })).vendor.id;
  await ok("POST", `/admin/vendors/${shopId}/status`, admin, { status: "approved" });
  await ok("PUT", "/admin/settings", admin, { ...settings, cod });
  addressId = (await ok("POST", "/addresses", cust, { label: "Home", recipient: "C", phone: "9111111111", line1: "1 St", city: "Delhi", pincode: "110001", lat: 28.63, lng: 77.22 })).id;
});
after(async () => { server.close(); await mod.pool.end(); });

const bag = (more = {}) => ({ categoryId: food, name: "Chips", unit: "90 g", mrp: 6000, price: 5000, stock: 100, ...more });

test("food: needs an FSSAI number, which buyers see together with the product details", async () => {
  bar = (await ok("POST", "/vendor/products", shop, bag({ categoryId: soap, name: "Bar" }))).id; // not food
  assert.equal(await code("POST", "/vendor/products", shop, bag()), "fssai_missing");
  const me = { storeName: "Shop", ownerName: "S", address: "y", pincode: "110001", gstin: "", payoutUpi: "" };
  assert.equal(await code("PUT", "/vendor/me", shop, { ...me, fssai: "123" }), "fssai");
  await ok("PUT", "/vendor/me", shop, { ...me, fssai: "12345678901234" });
  const p = await ok("POST", "/vendor/products", shop, bag({ manufacturer: "Acme Foods, Pune", originCountry: "India", shelfLife: "6 months", foodType: "veg", expiresOn: "2099-02-28" }));
  chips = p.id;
  assert.equal(p.expiresOn, "2099-02-28");
  assert.equal(await code("PUT", "/vendor/me", shop, { ...me, fssai: "" }), "fssai_missing", "a food shop cannot remove its number");
  const seen = await ok("GET", `/products/${chips}`);
  assert.deepEqual([seen.fssai, seen.manufacturer, seen.originCountry, seen.shelfLife, seen.foodType, seen.expiresOn], ["12345678901234", "Acme Foods, Pune", "India", "6 months", "veg", "2099-02-28"]);
  assert.equal((await ok("GET", `/products/${bar}`)).fssai, "");
  await ok("PUT", `/vendor/products/${chips}`, shop, bag()); // an older app does not send the details
  assert.equal((await ok("GET", `/products/${chips}`)).manufacturer, "Acme Foods, Pune");
  assert.equal((await call("PUT", `/vendor/products/${chips}`, shop, bag({ expiresOn: "2026-02-30" }))).status, 400);
  await ok("PUT", `/vendor/products/${chips}`, shop, bag({ expiresOn: "2020-01-01" }));
  assert.equal((await call("GET", `/products/${chips}`)).status, 404, "past its use-by date");
  assert.equal((await ok("POST", "/cart/quote", "", { pincode: "110001", items: [{ productId: chips, qty: 1 }] })).canCheckout, false);
  await ok("PUT", `/vendor/products/${chips}`, shop, bag({ expiresOn: "" }));
  assert.equal((await ok("GET", `/products/${chips}`)).expiresOn, null);
});

test("hours: the shop opens and closes by itself, also past midnight, and its switch still closes it", async () => {
  const at = async (minutes: number) => (await mod.db.one("SELECT to_char(now() AT TIME ZONE 'Asia/Kolkata' + make_interval(mins => $1), 'HH24:MI') AS t", [minutes]))!.t as string;
  const open = async () => (await ok("GET", `/products/${chips}`)).vendorOpen;
  const hours = async (from: number, to: number) => (await ok("POST", "/vendor/me/hours", shop, { opens: await at(from), closes: await at(to) })).vendor;
  assert.equal((await hours(-60, 60)).openNow, true); assert.equal(await open(), true);
  assert.equal((await hours(60, 120)).openNow, false); assert.equal(await open(), false);
  const line = (await ok("POST", "/cart/quote", "", { pincode: "110001", items: [{ productId: chips, qty: 1 }] })).items[0];
  assert.match(line.problem, /^Store is closed, opens at \d{1,2}:\d\d [AP]M$/);
  assert.equal((await hours(-60, -120)).openNow, true, "closes tomorrow"); // one of these three always spans midnight
  assert.equal((await hours(120, 60)).openNow, true);
  await ok("POST", "/vendor/me/open", shop, { isOpen: false });
  assert.equal(await open(), false);
  assert.equal((await ok("GET", `/products/${chips}`)).opensAt, null, "nobody knows when a switched-off shop opens");
  await ok("POST", "/vendor/me/open", shop, { isOpen: true });
  assert.equal((await call("POST", "/vendor/me/hours", shop, { opens: "09:00", closes: null })).status, 400);
  assert.equal((await call("POST", "/vendor/me/hours", shop, { opens: "09:00", closes: "09:00" })).status, 400);
  const off = (await ok("POST", "/vendor/me/hours", shop, { opens: null, closes: null })).vendor;
  assert.deepEqual([off.openTime, off.openNow], [null, true]);
});

test("cash orders: a limit on open ones and on the amount, also when many arrive at once", async () => {
  await ok("PUT", "/admin/settings", admin, { ...settings, cod: { ...cod, maxOpen: 2, maxAmount: 20000 } });
  assert.equal((await place("cod", 5)).body.error.code, "cod_max_amount");
  const q = await ok("POST", "/cart/quote", "", { pincode: "110001", items: [{ productId: chips, qty: 5 }] });
  assert.deepEqual([q.codEnabled, q.codLimit], [false, 20000]);
  const r = await Promise.all([place(), place(), place(), place()]);
  assert.equal(r.filter((x) => x.status === 201).length, 2);
  assert.ok(r.filter((x) => x.status !== 201).every((x) => x.body.error.code === "cod_max_open"));
  assert.equal((await place("upi")).status, 201, "paying first is always possible");
  for (const x of r) if (x.status === 201) await ok("POST", `/orders/${x.body.id}/cancel`, cust, {});
  const id = (await mod.db.one("SELECT id FROM users WHERE phone='9111111111'"))!.id;
  await ok("POST", `/admin/customers/${id}/cod`, admin, { blocked: true });
  assert.equal((await place()).body.error.code, "cod_blocked");
  await ok("POST", `/admin/customers/${id}/cod`, admin, { blocked: false });
  await ok("PUT", "/admin/settings", admin, { ...settings, cod });
});

test("mobile number: checked by SMS before a cash order", async () => {
  assert.equal(await code("PUT", "/admin/settings", admin, { ...settings, cod: { ...cod, phoneCheck: "cod" } }), "sms_not_ready");
  const s = await ok("PUT", "/admin/sms", admin, { authKey: "msg-key", templateId: "abcdef123456" });
  assert.equal(JSON.stringify(s).includes("msg-key"), false);
  assert.equal(JSON.stringify(await ok("GET", "/admin/log", admin)).includes("msg-key"), false);
  await ok("PUT", "/admin/settings", admin, { ...settings, cod: { ...cod, phoneCheck: "cod" } });
  assert.equal((await place()).body.error.code, "phone_unverified");
  assert.equal((await place("upi")).status, 201);
  assert.equal(await code("POST", "/me/phone/code", cust, { phone: "9222222222" }), "account_exists");

  assert.deepEqual(await ok("POST", "/me/phone/code", cust, { phone: "9111111112" }), { ok: true }); // no code in the answer
  assert.deepEqual([sms[0]!.mobile, sms[0]!.key], ["919111111112", "msg-key"]);
  const good = sms[0]!.otp, bad = good === "111111" ? "222222" : "111111";
  assert.equal(await code("POST", "/me/phone", cust, { phone: "9111111112", code: bad }), "code_wrong");
  assert.equal(await code("POST", "/me/phone", cust, { phone: "9333333333", code: good }), "code_expired", "the code belongs to one number");
  assert.equal(await code("POST", "/me/phone", other, { phone: "9111111112", code: good }), "code_expired", "and to one account");
  const me = await ok("POST", "/me/phone", cust, { phone: "9111111112", code: good });
  assert.deepEqual([me.phone, me.phoneVerified], ["9111111112", true]);
  assert.equal(await code("POST", "/me/phone", cust, { phone: "9111111112", code: good }), "code_expired", "single use");
  const o = await place();
  assert.equal(o.status, 201);
  await ok("POST", `/orders/${o.body.id}/cancel`, cust, {});

  smsAnswer = { type: "error", message: "no balance" };
  assert.equal(await code("POST", "/me/phone/code", other, { phone: "9222222222" }), "sms_failed");
  smsAnswer = { type: "success" };
  for (let i = 0; i < 2; i++) await ok("POST", "/me/phone/code", other, { phone: "9222222222" });
  assert.equal((await call("POST", "/me/phone/code", other, { phone: "9222222222" })).status, 429);
  await ok("PUT", "/admin/settings", admin, { ...settings, cod });
});

test("online payment: only Razorpay's own answer counts, once, and refunds go back the same way", async () => {
  assert.equal((await place("online")).body.error.code, "payment_method");
  const keys = { keyId: "rzp_test_abcdefgh", keySecret: "right", enabled: true };
  assert.equal(await code("PUT", "/admin/gateway", admin, { ...keys, keySecret: "wrong" }), "gateway_failed");
  const g = await ok("PUT", "/admin/gateway", admin, keys);
  assert.equal("keySecret" in g, false); assert.equal(g.webhookUrl, "https://shop.example/api/v1/payments/razorpay");
  assert.equal((await ok("PUT", "/admin/gateway", admin, { ...keys, keySecret: "" })).webhookSecret, g.webhookSecret, "saving again keeps both secrets");
  assert.equal((await ok("POST", "/cart/quote", "", { pincode: "110001", items: [{ productId: chips, qty: 1 }] })).onlineEnabled, true);

  const o = (await place("online")).body, vo = o.vendorOrders[0].id;
  assert.deepEqual([o.status, o.upi], ["awaiting_payment", null]);
  assert.equal(await code("POST", `/orders/${o.id}/pay`, other), "not_found");
  const [a, b] = await Promise.all([ok("POST", `/orders/${o.id}/pay`, cust), ok("POST", `/orders/${o.id}/pay`, cust)]);
  assert.equal(a.url, b.url, "one page per order");
  const link = [...links.values()].at(-1);
  assert.deepEqual([link.amount, link.accept_partial, link.callback_url], [o.total, false, "https://shop.example/paid"]);
  assert.equal((await ok("POST", `/orders/${o.id}/pay/check`, cust)).status, "awaiting_payment");
  assert.equal(await code("POST", `/orders/${o.id}/payment`, cust, (() => { const fd = new FormData(); fd.set("utr", "123456789012"); return fd; })()), "payment_state", "no UTR for an online order");

  const hook = (secret: string) => { const raw = JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: { id: link.id, status: "paid" } } } }); return realFetch(`${root}/api/v1/payments/razorpay`, { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": createHmac("sha256", secret).update(raw).digest("hex") }, body: raw }); };
  assert.equal((await hook("guess")).status, 400);
  assert.equal((await hook(g.webhookSecret)).status, 200);
  assert.equal((await ok("GET", `/orders/${o.id}`, cust)).status, "awaiting_payment", "the message says paid, Razorpay does not");
  pay(link.id);
  await Promise.all([hook(g.webhookSecret), hook(g.webhookSecret), gateway.sweepLinks()]);
  const paid = await ok("GET", `/orders/${o.id}`, cust);
  assert.deepEqual([paid.status, paid.paymentStatus, paid.payment.utr], ["placed", "verified", `pay_${link.id}`]);
  assert.equal((await mod.db.one("SELECT count(*) AS n FROM payments WHERE order_id=$1", [o.id]))!.n, 1);
  assert.equal((await ok("GET", "/vendor/orders?tab=new", shop)).items.some((x: any) => x.id === vo && x.collectCash === 0), true);

  await ok("POST", `/vendor/orders/${vo}/cancel`, shop, { reason: "Ran out" });
  const refund = (await ok("GET", "/admin/refunds", admin)).items[0];
  razorpayDown = true;
  assert.equal(await code("POST", `/admin/refunds/${refund.id}/online`, admin), "gateway_failed");
  razorpayDown = false;
  await Promise.all([1, 2].map(() => call("POST", `/admin/refunds/${refund.id}/online`, admin)));
  assert.deepEqual([...refundsMade.values()].map((r) => [r.payment, r.amount]), [[`pay_${link.id}`, o.total]]);
  assert.equal((await ok("GET", `/orders/${o.id}`, cust)).vendorOrders[0].refunds[0].reference, "rfnd_1");
});

test("online payment: unpaid orders end and their page closes; money that still arrives is refunded", async () => {
  const start = await stock(), late = (id: number) => mod.db.run("UPDATE orders SET payment_due_at=now()-interval '1 minute' WHERE id=$1", [id]);
  const open = async () => { const o = (await place("online")).body; await ok("POST", `/orders/${o.id}/pay`, cust); return { o, link: [...links.values()].at(-1) }; };
  const x = await open();
  await late(x.o.id); await gateway.sweepLinks(); await orders.expireUnpaid();
  assert.deepEqual([x.link.status, (await ok("GET", `/orders/${x.o.id}`, cust)).status, await stock()], ["cancelled", "cancelled", start]);

  const y = await open(); // paid in the last second: found before the order would expire
  pay(y.link.id); await late(y.o.id); await gateway.sweepLinks(); await orders.expireUnpaid();
  assert.equal((await ok("GET", `/orders/${y.o.id}`, cust)).status, "placed");

  const z = await open(); // the customer cancels in the app while paying in the browser
  razorpayDown = true; await ok("POST", `/orders/${z.o.id}/cancel`, cust, {}); await gateway.sweepLinks(); razorpayDown = false;
  pay(z.link.id); await gateway.sweepLinks(); await gateway.sweepLinks();
  const seen = await ok("GET", `/orders/${z.o.id}`, cust);
  assert.deepEqual([seen.status, seen.vendorOrders[0].refunds.map((r: any) => [r.amount, r.status])], ["cancelled", [[z.o.total, "pending"]]]);

  const w = await open(); // an amount that does not match is never accepted
  pay(w.link.id, 100); await gateway.sweepLinks();
  assert.equal((await ok("GET", `/orders/${w.o.id}`, cust)).status, "awaiting_payment");
  w.link.status = "cancelled"; await gateway.sweepLinks(); await ok("POST", `/orders/${w.o.id}/cancel`, cust, {});
});

test("the road and the time: from Google, only for those of this order, not too often, and never in the way", async () => {
  await ok("PUT", "/admin/settings", admin, { ...settings, cod });
  await ok("POST", "/admin/riders", admin, { phone: "9222222222", name: "R" });
  await mod.db.run("UPDATE vendors SET lat=28.66, lng=77.2 WHERE id=$1", [shopId]);
  const rider = (await ok("GET", "/admin/riders", admin)).find((r: any) => r.phone === "9222222222"), o = (await place()).body, id = o.vendorOrders[0].id;
  const to = (status: string) => ok("POST", `/admin/vendor-orders/${id}/status`, admin, { status }), here = { lat: 28.65, lng: 77.15 };
  await to("accepted"); await ok("POST", `/admin/vendor-orders/${id}/rider`, admin, { riderId: rider.id });
  assert.deepEqual(await ok("POST", `/rider/orders/${id}/way`, other, here), { items: [] }, "not set up");

  assert.equal(await code("PUT", "/admin/maps", admin, { apiKey: "AIza" + "x".repeat(35) }), "maps_failed");
  assert.deepEqual(await ok("GET", "/admin/maps", admin), { configured: false });
  const policy = async () => (await (await realFetch(`${root}/privacy`)).text()).includes("Google Maps shows");
  assert.equal(await policy(), false);
  assert.deepEqual(await ok("PUT", "/admin/maps", admin, { apiKey: MAPS_KEY }), { configured: true }, "the key is not sent back");
  assert.equal(await policy(), true);
  assert.equal(JSON.stringify(await mod.db.many("SELECT * FROM admin_log")).includes(MAPS_KEY), false, "nor written in the record of changes");

  googleAsked.length = 0;
  const way = { id, seconds: 420, meters: 2100, line: "_p~iF~ps|U_ulLnnqC" }, ll = (latitude: number, longitude: number) => ({ latitude, longitude });
  assert.deepEqual(await ok("POST", `/rider/orders/${id}/way`, other, here), { items: [way] });
  assert.equal((await call("POST", `/rider/orders/${id}/way`, cust, here)).status, 404, "not their delivery");
  await to("packed"); await to("out_for_delivery");
  assert.deepEqual(await ok("GET", `/orders/${o.id}/ways`, cust), { items: [] }, "the place is not shared");
  assert.deepEqual(await ok("POST", `/rider/orders/${id}/way`, other, here), { items: [way] }, "the next stop does not wait");
  await ok("POST", "/rider/place", other, { lat: 28.64, lng: 77.2 });
  assert.deepEqual(await ok("GET", `/orders/${o.id}/ways`, cust), { items: [way] });
  assert.deepEqual(await ok("GET", `/orders/${o.id}/ways`, cust), { items: [] }, "asked again at once");
  assert.equal((await call("GET", `/orders/${o.id}/ways`, other)).status, 404, "not their order");
  assert.deepEqual(googleAsked, [[ll(28.65, 77.15), ll(28.66, 77.2)], [ll(28.65, 77.15), ll(28.63, 77.22)], [ll(28.64, 77.2), ll(28.63, 77.22)]]);

  const second = (await place()).body, sid = second.vendorOrders[0].id;
  await ok("POST", `/admin/vendor-orders/${sid}/status`, admin, { status: "accepted" }); await ok("POST", `/admin/vendor-orders/${sid}/rider`, admin, { riderId: rider.id });
  googleDown = true;
  assert.deepEqual(await ok("POST", `/rider/orders/${sid}/way`, other, here), { items: [] }, "Google is down");
  googleDown = false;
  await to("delivered");
  assert.equal((await call("POST", `/rider/orders/${id}/way`, other, here)).status, 404);
  for (const status of ["packed", "out_for_delivery", "delivered"]) await ok("POST", `/admin/vendor-orders/${sid}/status`, admin, { status });
  assert.deepEqual(await ok("PUT", "/admin/maps", admin, { apiKey: "" }), { configured: false });
});

test("a problem with an order: photo stays private, one at a time, answered by the admin, gone with the account", async () => {
  const o = (await place()).body, vo = o.vendorOrders[0].id, foreign = `/orders/${o.id}/problem`;
  const form = (more: Record<string, string> = {}, photo = true) => { const fd = new FormData(); for (const [k, v] of Object.entries({ vendorOrderId: String(vo), kind: "damaged", detail: "Packet was open", ...more })) fd.set(k, v); if (photo) fd.set("image", new Blob([new Uint8Array(PNG)], { type: "image/png" }), "a.png"); return fd; };
  for (const s of ["accepted", "packed", "out_for_delivery", "delivered"]) await ok("POST", `/vendor/orders/${vo}/status`, shop, { status: s });
  assert.equal(await code("POST", foreign, other, form()), "not_found");
  assert.equal((await call("POST", foreign, cust, form({ kind: "bored" }))).status, 400);
  await mod.db.run("UPDATE vendor_orders SET delivered_at=now()-interval '49 hours' WHERE id=$1", [vo]);
  assert.equal(await code("POST", foreign, cust, form()), "too_late");
  await mod.db.run("UPDATE vendor_orders SET delivered_at=now() WHERE id=$1", [vo]);
  const before = (await mod.db.one("SELECT count(*) AS n FROM files"))!.n;
  const c = (await ok("POST", foreign, cust, form())).vendorOrders[0].complaints[0];
  assert.deepEqual([c.kind, c.status, c.hasPhoto, "photo" in c], ["damaged", "open", true, false]);
  assert.equal(await code("POST", foreign, cust, form()), "already_reported");
  assert.equal((await mod.db.one("SELECT count(*) AS n FROM files"))!.n, before + 1, "a refused report leaves no photo behind");
  const photo = async (p: string, t: string) => (await call("GET", p, t)).status;
  assert.deepEqual(await Promise.all([photo(`/problems/${c.id}/photo`, cust), photo(`/problems/${c.id}/photo`, other), photo(`/vendor/problems/${c.id}/photo`, shop), photo(`/vendor/problems/${c.id}/photo`, owner), photo(`/admin/problems/${c.id}/photo`, admin), photo(`/admin/problems/${c.id}/photo`, cust)]), [200, 404, 200, 404, 200, 401]);
  assert.equal((await ok("GET", "/vendor/orders?tab=done", shop)).items.find((x: any) => x.id === vo).complaints[0].detail, "Packet was open");
  assert.equal((await ok("GET", "/admin/dashboard", admin)).problemsOpen, 1);
  await ok("POST", `/admin/problems/${c.id}/close`, admin, { status: "solved", reply: "Refunded" });
  assert.equal((await ok("GET", `/orders/${o.id}`, cust)).vendorOrders[0].complaints[0].reply, "Refunded");
  await ok("POST", foreign, cust, form({}, false)); // a new problem after the first was answered

  const again = await ok("GET", `/orders/${o.id}/again?pincode=110001`, cust);
  assert.deepEqual([again.items.map((i: any) => [i.product.id, i.qty]), again.missing], [[[chips, 1]], []]);
  await ok("POST", `/admin/products/${chips}/block`, admin, { blocked: true });
  assert.deepEqual(await ok("GET", `/orders/${o.id}/again?pincode=110001`, cust), { items: [], missing: ["Chips"] });
  await ok("POST", `/admin/products/${chips}/block`, admin, { blocked: false });

  await mod.db.run("UPDATE refunds SET status='processed' WHERE status='pending'");
  for (const x of (await ok("GET", "/orders", cust)).items) for (const v of x.vendorOrders) if (["placed", "awaiting_payment"].includes(v.status)) await mod.db.run("UPDATE vendor_orders SET status='cancelled' WHERE id=$1", [v.id]);
  await ok("POST", "/me/delete", cust, { password: person("9111111111").password });
  const left = await mod.db.one("SELECT (SELECT count(*) FROM complaints) AS c, (SELECT count(*) FROM files WHERE NOT is_public) AS f, (SELECT count(*) FROM otp_codes WHERE phone LIKE '91111%') AS o");
  assert.deepEqual(left, { c: 0, f: 0, o: 0 });
});

test("versions and crashes", async () => {
  assert.deepEqual(await ok("GET", "/app/config"), { minVersion: 0, latestVersion: 0, supportWhatsapp: "", supportPhone: "", smsLogin: false });
  assert.equal((await call("PUT", "/admin/settings", admin, { ...settings, versions: { min: 12, latest: 11 } })).status, 400, "would lock everyone out");
  await ok("PUT", "/admin/settings", admin, { ...settings, versions: { min: 11, latest: 12 } });
  assert.deepEqual(await ok("GET", "/app/config"), { minVersion: 11, latestVersion: 12, supportWhatsapp: "", supportPhone: "", smsLogin: false });

  const crash = (msg: string, version = 11) => ({ app: "customer", version, device: "Test", android: "15", trace: `java.lang.IllegalStateException: ${msg}\n\tat com.a.B.c(B.kt:1)\n\tat com.a.D.e(D.kt:2)` });
  await ok("POST", "/app/crash", "", crash("bad me@example.com 9876543210"));
  await ok("POST", "/app/crash", "", crash("other text"));
  await ok("POST", "/app/crash", "", crash("other text", 12));
  const list = (await ok("GET", "/admin/crashes", admin)).items;
  assert.deepEqual(list.map((c: any) => [c.version, c.count]).sort(), [[11, 2], [12, 1]]);
  assert.equal(/example\.com|98765/.test(JSON.stringify(list)), false, "nothing personal is kept");
  await ok("POST", "/admin/crashes/forget", admin, { fingerprint: list[0].fingerprint });
  assert.equal((await ok("GET", "/admin/crashes", admin)).items.length, 0);
});

import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import pg from "pg";

/** What the customer app shows around shopping: rows on the start page, shops, support, and logging in by SMS. */
const base = process.env.TEST_DATABASE_SERVER ?? "postgres://sukoon:sukoon@127.0.0.1:5544";
Object.assign(process.env, {
  NODE_ENV: "test", DATABASE_URL: `${base}/sukoon_test_experience`, UPLOAD_DIR: "./uploads/test", ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "test-password",
  OWNER_PHONE: "9000000001", OWNER_EMAIL: "u9000000001@example.com", MAIL_FROM: "", SMTP_HOST: "", BREVO_API_KEY: "",
});
let server: Server, root: string, mod: typeof import("../src/db.js");
let admin = "", shop = "", ann = "", bob = "", shopId = 0, dairy = 0, home = 0, milk = 0, bread = 0, curd = 0, soap = 0, n = 0;
const address: Record<string, number> = {};
async function call(method: string, p: string, token = "", body?: unknown) {
  const form = body instanceof FormData;
  const r = await fetch(`${root}/api/v1${p}`, { method, headers: { ...(token && { authorization: `Bearer ${token}` }), ...(form ? {} : { "content-type": "application/json" }) }, body: form ? body : body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
}
async function ok(method: string, p: string, token = "", body?: unknown) {
  const r = await call(method, p, token, body);
  assert.ok(r.status < 300, `${method} ${p} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
const code = async (...a: Parameters<typeof call>) => (await call(...a)).body.error?.code;
async function join(phone: string) {
  const person = { name: `P${phone.slice(-1)} Kumar`, phone, email: `u${phone}@example.com`, password: `pass-${phone}` };
  const { devCode } = await ok("POST", "/auth/signup/code", "", person);
  const token = (await ok("POST", "/auth/signup", "", { ...person, code: devCode })).token as string;
  address[token] = (await ok("POST", "/addresses", token, { label: "Home", recipient: "C", phone, line1: "1 St", city: "Delhi", pincode: "110001" })).id;
  return token;
}
async function order(token: string, ids: number[], paymentMethod = "cod") {
  const items = ids.map((productId) => ({ productId, qty: 1 })), q = await ok("POST", "/cart/quote", token, { pincode: "110001", items });
  return ok("POST", "/orders", token, { addressId: address[token], items, paymentMethod, expectedTotal: q.total, idempotencyKey: `experience-${++n}` });
}
const step = async (id: number, ...to: string[]) => { for (const status of to) await ok("POST", `/admin/vendor-orders/${id}/status`, admin, { status }); };
const deliver = async (o: any) => { for (const v of o.vendorOrders) await step(v.id, "accepted", "packed", "out_for_delivery", "delivered"); };
const start = (token = "") => ok("GET", "/home?pincode=110001", token);
const names = (list: any[]) => list.map((p) => p.name);

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  await c.query("DROP DATABASE IF EXISTS sukoon_test_experience WITH (FORCE)");
  await c.query("CREATE DATABASE sukoon_test_experience");
  await c.end();
  mod = await import("../src/db.js");
  await (await import("../src/migrations.js")).runMigrations();
  server = (await import("../src/app.js")).createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  admin = (await ok("POST", "/admin/login", "", { username: "admin", password: "test-password" })).token;
  await ok("POST", "/admin/areas", admin, { name: "CP", city: "Delhi", pincode: "110001", deliveryFee: 2000, freeAbove: null, minOrder: 100, etaMinutes: 15 });
  dairy = (await ok("POST", "/admin/categories", admin, { name: "Dairy", isFood: true })).id;
  home = (await ok("POST", "/admin/categories", admin, { name: "Home care" })).id;
  shop = await join("9000000002"); ann = await join("9111111111"); bob = await join("9222222222");
  shopId = (await ok("POST", "/vendor/register", shop, { storeName: "Shop One", ownerName: "S", address: "y", pincode: "110001", fssai: "12345678901234", gstEnrolment: "07TESTENROL0001" })).vendor.id;
  await ok("POST", `/admin/vendors/${shopId}/status`, admin, { status: "approved" });
  const add = async (categoryId: number, name: string) => (await ok("POST", "/vendor/products", shop, { categoryId, name, unit: "1", mrp: 10000, price: 9000, stock: 50, images: [] })).id;
  milk = await add(dairy, "Milk"); bread = await add(dairy, "Bread"); curd = await add(dairy, "Curd"); soap = await add(home, "Soap");
  await ok("PUT", "/admin/settings", admin, { commissionBps: 1000, upiId: "shop@upi", upiName: "S", codEnabled: true, upiEnabled: true, codCollector: "vendor", paymentWindowMinutes: 30, supportPhone: "", cod: { phoneCheck: "off", maxOpen: null, maxAmount: null } });
});
after(async () => { server.close(); await mod.pool.end(); });

test("without orders the start page claims nothing, also for a guest", async () => {
  const h = await start();
  assert.deepEqual([h.bestSellers, h.trending, h.buyAgain, h.recommended], [[], [], [], []]);
  assert.deepEqual(h.stores.map((s: any) => [s.id, s.storeName, s.isOpen, s.products]), [[shopId, "Shop One", true, 4]]);
});

test("best sellers need two buyers; what someone bought is only for them", async () => {
  await deliver(await order(ann, [milk, bread]));
  assert.deepEqual((await start()).bestSellers, [], "one buyer is not enough");
  await deliver(await order(shop, [soap]));
  assert.deepEqual((await start()).bestSellers, [], "a shop cannot push its own products");
  const o = await order(bob, [milk, bread]);
  assert.deepEqual(names((await start()).bestSellers).sort(), ["Bread", "Milk"]);
  assert.deepEqual((await start(bob)).buyAgain, [], "not delivered yet");
  await deliver(o);
  await deliver(await order(ann, [milk]));
  const mine = await start(ann);
  assert.deepEqual(names(mine.buyAgain), ["Milk", "Bread"], "the most often bought first");
  assert.deepEqual(names(mine.recommended), ["Curd"], "the same category, not bought yet");
  assert.deepEqual((await start()).buyAgain, [], "a guest sees nobody's orders");
  await mod.db.run("UPDATE products SET stock=0 WHERE id=$1", [milk]);
  assert.deepEqual(names((await start(ann)).buyAgain), ["Bread"], "sold out");
  await mod.db.run("UPDATE products SET stock=50 WHERE id=$1", [milk]);
});

test("bought together, and the page of a shop", async () => {
  assert.deepEqual(names(await ok("GET", `/products/${milk}/together?pincode=110001`)), ["Bread"]);
  assert.deepEqual(await ok("GET", `/products/${soap}/together?pincode=110001`), []);
  const s = await ok("GET", `/stores/${shopId}?pincode=110001`);
  assert.deepEqual([s.storeName, s.here, s.etaMinutes, s.isOpen], ["Shop One", true, 15, true]);
  assert.equal((await ok("GET", `/stores/${shopId}?pincode=999999`)).here, false);
  assert.equal(await code("GET", "/stores/9999?pincode=110001"), "not_found");
  assert.equal((await ok("GET", `/products?pincode=110001&vendorId=${shopId}`)).items.length, 4);
  assert.equal(await code("GET", "/orders"), "unauthorized");
  const d = await ok("GET", "/vendor/dashboard", shop);
  assert.deepEqual([d.weekSales, d.monthSales, d.monthOrders], [54000, 54000, 4]);
});

test("support: a payment problem before the shop has the order, the answer, and the refund", async () => {
  const o = await order(ann, [milk], "upi"), vo = o.vendorOrders[0].id;
  const report = (kind: string) => { const x = new FormData(); x.set("vendorOrderId", String(vo)); x.set("kind", kind); x.set("detail", "Money left my account"); return call("POST", `/orders/${o.id}/problem`, ann, x); };
  assert.equal((await report("late")).body.error.code, "bad_status");
  assert.equal((await report("payment")).status, 201);
  const told = async (phone: string) => (await mod.db.many("SELECT 1 FROM notifications n JOIN users u ON u.id=n.user_id WHERE u.phone=$1 AND n.title='A customer has a problem'", [phone])).length;
  assert.deepEqual([await told("9000000001"), await told("9000000002")], [1, 0], "a payment is not the shop's business");
  let s = await ok("GET", "/me/support", ann);
  assert.deepEqual(s.problems.map((p: any) => [p.kind, p.status, p.orderCode, p.storeName]), [["payment", "open", o.code, "Shop One"]]);
  await ok("POST", `/admin/problems/${s.problems[0].id}/close`, admin, { status: "solved", reply: "We found it" });
  const form = new FormData(); form.set("utr", "123456789012");
  await ok("POST", `/orders/${o.id}/payment`, ann, form);
  await ok("POST", `/admin/payments/${(await ok("GET", "/admin/payments?status=submitted", admin)).items[0].id}/review`, admin, { approve: true, note: "" });
  await ok("POST", `/orders/${o.id}/cancel`, ann, { reason: "x" });
  s = await ok("GET", "/me/support", ann);
  assert.deepEqual([s.problems[0].status, s.problems[0].reply], ["solved", "We found it"]);
  assert.deepEqual(s.refunds.map((r: any) => [r.amount, r.status, r.orderCode]), [[11000, "pending", o.code]]);
  assert.deepEqual(await ok("GET", "/me/support", bob), { problems: [], returns: [], refunds: [] });
});

test("my reviews: what waits for a rating, and what was written", async () => {
  let r = await ok("GET", "/me/reviews", ann);
  assert.deepEqual([r.mine, names(r.waiting).sort()], [[], ["Bread", "Milk"]]);
  await ok("PUT", `/products/${milk}/my-review`, ann, { rating: 4, body: "Fresh" });
  r = await ok("GET", "/me/reviews", ann);
  assert.deepEqual([r.mine.map((x: any) => [x.productId, x.rating, x.body]), names(r.waiting)], [[[milk, 4, "Fresh"]], ["Bread"]]);
});

test("the customer learns that a delivery person was chosen, but not who, until the order leaves", async () => {
  await ok("POST", "/vendor/riders", shop, { phone: "9222222222", name: "Bob" });
  const o = await order(ann, [curd]), vo = o.vendorOrders[0].id, see = async () => (await ok("GET", `/orders/${o.id}`, ann)).vendorOrders[0];
  await step(vo, "accepted");
  assert.equal((await see()).riderChosen, false);
  await ok("POST", `/vendor/orders/${vo}/rider`, shop, { riderId: (await ok("GET", "/vendor/riders", shop))[0].id });
  assert.deepEqual([(await see()).riderChosen, (await see()).rider], [true, undefined]);
  await step(vo, "packed", "out_for_delivery");
  assert.equal((await see()).rider.name, "Bob");
  await step(vo, "delivered");
});

test("SMS login: off at first, only for confirmed numbers, and with its own codes", async () => {
  const phone = "9111111111", ask = () => call("POST", "/auth/phone/code", "", { phone });
  assert.equal((await ask()).body.error.code, "sms_login_off");
  assert.equal(await code("POST", "/auth/phone", "", { phone, code: "123456" }), "sms_login_off");
  assert.equal((await ok("GET", "/app/config")).smsLogin, false);
  const settings = await ok("GET", "/admin/settings", admin);
  assert.equal(await code("PUT", "/admin/settings", admin, { ...settings, upiQrUrl: null, smsLogin: true, businessGstin: "" }), "sms_not_ready");
  await mod.db.run("UPDATE settings SET sms_login=true");
  assert.equal((await ok("GET", "/app/config")).smsLogin, true);

  assert.equal((await ask()).body.devCode, undefined, "the number was never confirmed");
  assert.equal(await code("POST", "/auth/phone", "", { phone, code: "123456" }), "code_wrong");
  const confirm = (await ok("POST", "/me/phone/code", ann, { phone })).devCode;
  await ok("POST", "/me/phone", ann, { phone, code: confirm });
  const other = (await ok("POST", "/me/phone/code", ann, { phone })).devCode;
  assert.equal(await code("POST", "/auth/phone", "", { phone, code: other }), "code_wrong", "a code for something else");
  const { devCode } = (await ask()).body;
  assert.match(devCode, /^\d{6}$/);
  const { token, user } = await ok("POST", "/auth/phone", "", { phone, code: devCode });
  assert.equal(user.phone, phone);
  assert.equal((await ok("GET", "/me", token)).id, user.id);
  assert.equal(await code("POST", "/auth/phone", "", { phone, code: devCode }), "code_expired", "works once");
  assert.equal((await ask()).status, 429, "every SMS costs money");
});

test("pickup: the shop types the rider's code, the rider adds a photo, and only then the order leaves", async () => {
  const rider = bob, png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const o = await order(ann, [curd]), vo = o.vendorOrders[0].id, id = (await ok("GET", "/vendor/riders", shop))[0].id;
  const job = async () => (await ok("GET", "/rider/orders", rider)).items.find((x: any) => x.id === vo);
  const start = (t: string, photo = true) => { const x = new FormData(); if (photo) x.set("image", new Blob([png], { type: "image/png" }), "p.png"); return call("POST", `/rider/orders/${vo}/start`, t, x); };
  const hand = (c: string) => call("POST", `/vendor/orders/${vo}/handover`, shop, { code: c });
  await step(vo, "accepted");
  await ok("POST", `/vendor/orders/${vo}/rider`, shop, { riderId: id });
  const pin = (await job()).pickupCode, wrong = pin === "1111" ? "2222" : "1111";
  assert.match(pin, /^\d{4}$/);
  assert.equal((await hand(pin)).body.error.code, "bad_status", "not packed yet");
  await ok("POST", `/vendor/orders/${vo}/status`, shop, { status: "packed" });

  const seen = await ok("GET", `/vendor/orders/${vo}`, shop);
  assert.deepEqual([seen.needsPickup, seen.pickupCode, seen.handedAt], [true, undefined, null], "the shop has to ask for the code");
  assert.ok(!JSON.stringify(await ok("GET", `/orders/${o.id}`, ann)).includes("pickup"), "nothing for the customer");
  for (const [p, t] of [[`/vendor/orders/${vo}/status`, shop], [`/rider/orders/${vo}/status`, rider]] as const) assert.equal(await code("POST", p, t, { status: "out_for_delivery" }), "pickup_code_needed");
  assert.equal((await start(rider)).body.error.code, "pickup_code_needed");
  assert.match((await hand(wrong)).body.error.message, /4 tries left/);
  assert.equal((await call("POST", `/vendor/orders/${vo}/handover`, ann, { code: pin })).status, 403, "only a shop");

  assert.ok((await hand(pin)).body.handedAt);
  assert.equal((await hand(wrong)).status, 200, "already done");
  assert.deepEqual([(await job()).handed, (await job()).pickupCode], [true, null]);
  assert.equal(await code("POST", `/rider/orders/${vo}/status`, rider, { status: "out_for_delivery" }), "photo_needed");
  assert.equal((await start(rider, false)).body.error.code, "no_image");
  assert.equal((await start(ann)).status, 404, "somebody else");
  assert.equal((await start(rider)).status, 200);
  assert.equal((await start(rider)).status, 200, "a repeated tap");
  const sent = await ok("GET", `/vendor/orders/${vo}`, shop);
  assert.deepEqual([sent.status, sent.hasPickupPhoto], ["out_for_delivery", true]);
  for (const [p, t] of [[`/vendor/orders/${vo}/pickup-photo`, shop], [`/admin/vendor-orders/${vo}/pickup-photo`, admin]]) assert.equal((await fetch(`${root}/api/v1${p}`, { headers: { authorization: `Bearer ${t}` } })).status, 200);
  await ok("POST", "/rider/place", rider, { lat: 28.62, lng: 77.21 });
  assert.equal((await ok("GET", `/orders/${o.id}`, ann)).vendorOrders[0].rider.place.lat, 28.62);

  // It comes back: the next try starts from the beginning.
  await ok("POST", `/rider/orders/${vo}/failed`, rider, { problem: "not_home", note: "" });
  assert.deepEqual([(await job()).handed, (await ok("GET", `/vendor/orders/${vo}`, shop)).hasPickupPhoto], [false, false]);
  assert.equal((await mod.db.one("SELECT count(*) AS n FROM files WHERE NOT is_public"))!.n, 0, "the old photo is gone");
  for (let i = 0; i < 5; i++) { const now = (await job()).pickupCode; await hand(now === "1111" ? "2222" : "1111"); }
  assert.equal((await hand((await job()).pickupCode)).body.error.code, "code_locked");
  await ok("POST", `/vendor/orders/${vo}/rider`, shop, { riderId: null });
  await ok("POST", `/vendor/orders/${vo}/rider`, shop, { riderId: id });
  assert.equal((await hand((await job()).pickupCode)).status, 200, "a new code");
  await ok("POST", `/vendor/orders/${vo}/rider`, shop, { riderId: null });
  await ok("POST", `/vendor/orders/${vo}/status`, shop, { status: "out_for_delivery" }); // the shop brings it itself, without any of this
});

test("offers: who is online near the shop is asked, the first to accept brings it, and the pickup code only shows at the shop", async () => {
  await mod.db.run("UPDATE vendors SET lat=28.63, lng=77.21 WHERE id=$1", [shopId]);
  const cat = await join("9444444444"), far = await join("9555555555");
  for (const [phone, name] of [["9444444444", "Cat"], ["9555555555", "Far"]]) await ok("POST", "/admin/riders", admin, { phone, name });
  const here = { lat: 28.64, lng: 77.21 }, duty = (t: string, at: object = here) => ok("POST", "/rider/duty", t, at);
  assert.deepEqual(await duty(ann), { online: false, active: false, offers: [] }, "not a delivery person");
  for (const t of [bob, cat]) assert.deepEqual(await duty(t), { online: true, active: false, offers: [] });
  await duty(far, { lat: 28.9, lng: 77.21 });

  const o = await order(ann, [curd]), vo = o.vendorOrders[0].id, seen = async () => ok("GET", `/vendor/orders/${vo}`, shop);
  assert.deepEqual((await duty(bob)).offers, [], "the shop has not accepted it");
  await step(vo, "accepted");
  const [offer] = (await duty(bob)).offers;
  assert.deepEqual([offer.id, offer.storeName, offer.bringTo, Math.round(offer.shopKm * 10), offer.collectCash > 0], [vo, "Shop One", "1 St, Delhi, 110001", 11, true]);
  assert.ok(!JSON.stringify(offer).includes("9111111111"), "no number before accepting");
  assert.equal((await duty(cat)).offers.length, 1);
  assert.deepEqual((await duty(far, { lat: 28.9, lng: 77.21 })).offers, [], "too far away");
  await duty(bob);
  const told = await mod.db.many("SELECT body, ring FROM notifications WHERE tag=$1", [`offer-${vo}`]);
  assert.equal(told.length, 2, "each is told once");
  assert.ok(told[0]!.ring && /^Shop 1\.1 km from you\. Then to Delhi, 110001\./.test(told[0]!.body), told[0]!.body);
  assert.equal((await seen()).asked, 2);
  assert.equal(await code("POST", `/rider/offers/${vo}/accept`, far), "not_found", "was not asked");

  await ok("POST", `/rider/offers/${vo}/decline`, cat);
  assert.deepEqual((await duty(cat)).offers, []);
  await mod.db.run("UPDATE delivery_offers SET declined=false");
  const both = await Promise.all([bob, cat].map((t) => call("POST", `/rider/offers/${vo}/accept`, t)));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], "only one gets it");
  const winner = both[0]!.status === 200 ? bob : cat, loser = winner === bob ? cat : bob;
  await ok("POST", `/rider/offers/${vo}/accept`, winner); // a repeated tap
  assert.equal(await code("POST", `/rider/offers/${vo}/accept`, loser), "taken");
  assert.equal((await mod.db.many("SELECT 1 FROM notifications WHERE tag=$1", [`offer-${vo}`])).length, 0);

  // One at a time: the next order is only for the other one.
  const next = (await order(ann, [curd])).vendorOrders[0].id;
  await step(next, "accepted");
  assert.deepEqual([(await duty(winner)).offers.length, (await duty(loser)).offers.map((x: any) => x.id)], [0, [next]]);
  await ok("POST", `/admin/vendor-orders/${next}/cancel`, admin, { reason: "x" });
  assert.deepEqual((await duty(loser)).offers, []);

  // The code only shows at the shop.
  const job = async (t = winner) => (await ok("GET", "/rider/orders", t)).items.find((x: any) => x.id === vo), arrive = (t: string, b: object) => call("POST", `/rider/orders/${vo}/arrive`, t, b);
  assert.deepEqual([(await job()).pickupCode, (await job()).arrived], [null, false]);
  const no = await arrive(winner, here);
  assert.deepEqual([no.body.error.code, no.body.error.message], ["too_far", "The shop is 1.1 km away. Go there first."]);
  const near = { lat: 28.6310, lng: 77.21, accuracy: 15 };
  assert.equal((await arrive(winner, { ...near, fake: true })).body.error.code, "fake_place");
  assert.equal((await arrive(winner, { lat: 28.633, lng: 77.21, accuracy: 9000 })).body.error.code, "too_far", "a vague place does not help");
  assert.equal((await arrive(winner, { ...near, accuracy: 9000 })).body.error.code, "no_gps");
  assert.equal((await arrive(loser, near)).status, 404);
  assert.equal((await arrive(winner, near)).status, 200);
  assert.match((await job()).pickupCode, /^\d{4}$/);

  // Something came up: the others are asked again, and the next one has to go there too.
  await ok("POST", `/rider/orders/${vo}/give-back`, winner);
  assert.deepEqual([(await duty(winner)).offers.length, (await duty(loser)).offers.length], [0, 1]);
  await ok("POST", `/rider/offers/${vo}/accept`, loser);
  assert.equal((await job(loser)).pickupCode, null);
  assert.equal(await code("POST", `/admin/vendor-orders/${vo}/waive-arrival`, admin, { reason: "" }), "validation");
  await ok("POST", `/admin/vendor-orders/${vo}/waive-arrival`, admin, { reason: "GPS is broken" });
  const pin = (await job(loser)).pickupCode;
  assert.match(pin, /^\d{4}$/);
  const history = (await ok("GET", `/admin/orders?q=${o.code}`, admin)).items[0].vendorOrders[0].events.map((e: any) => [e.status, e.actor]);
  assert.deepEqual(history.slice(-5), [["rider_accepted", "rider"], ["rider_at_shop", "rider"], ["rider_gave_back", "rider"], ["rider_accepted", "rider"], ["arrival_waived", "admin"]]);
  assert.ok(!/rider_|arrival_|atShop/.test(JSON.stringify(await ok("GET", `/orders/${o.id}`, ann))), "nothing for the customer");
  await ok("POST", `/vendor/orders/${vo}/status`, shop, { status: "packed" });
  await ok("POST", `/vendor/orders/${vo}/handover`, shop, { code: pin });
  assert.equal(await code("POST", `/rider/orders/${vo}/give-back`, loser), "has_goods");
  await step(vo, "out_for_delivery", "delivered");

  await ok("DELETE", "/rider/duty", bob);
  const last = (await order(ann, [curd])).vendorOrders[0].id;
  await step(last, "accepted");
  assert.equal((await mod.db.many("SELECT 1 FROM delivery_offers f JOIN users u ON u.id=f.user_id WHERE vendor_order_id=$1 AND u.phone='9222222222'", [last])).length, 0, "offline");
});

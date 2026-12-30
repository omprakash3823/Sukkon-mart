import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import pg from "pg";

const base = process.env.TEST_DATABASE_SERVER ?? "postgres://sukoon:sukoon@127.0.0.1:5544";
Object.assign(process.env, {
  NODE_ENV: "test", DATABASE_URL: `${base}/sukoon_test_push`, UPLOAD_DIR: "./uploads/test", ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "test-password",
  OWNER_PHONE: "9000000001", OWNER_EMAIL: "u9000000001@example.com", MAIL_FROM: "", SMTP_HOST: "", BREVO_API_KEY: "",
});

/* A stand-in for Firebase: records what would reach each phone. */
type Msg = { token?: string; topic?: string; notification: { title: string; body: string }; data: any; android: any };
let sent: Msg[] = [], answer: (m: Msg) => number = () => 200;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input);
  if (url.startsWith("https://oauth2.googleapis.com/")) return Response.json({ access_token: "t", expires_in: 3600 });
  if (url.startsWith("https://fcm.googleapis.com/")) {
    const b = JSON.parse(init.body), status = answer(b.message);
    if (status === 200 && !b.validate_only) sent.push(b.message);
    return Response.json(status === 404 ? { error: { details: [{ errorCode: "UNREGISTERED" }] } } : {}, { status });
  }
  return realFetch(input, init);
}) as typeof fetch;

let server: Server, root: string, mod: typeof import("../src/db.js"), orders: typeof import("../src/services/orders.js"), push: typeof import("../src/services/push.js");
let admin = "", owner = "", shop = "", cust = "", shopId = 0, chips = 0, addressId = 0, n = 0;
async function call(method: string, p: string, token = "", body?: unknown) {
  const r = await realFetch(`${root}/api/v1${p}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
}
async function ok(method: string, p: string, token = "", body?: unknown) {
  const r = await call(method, p, token, body);
  assert.ok(r.status < 300, `${method} ${p} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
const person = (phone: string) => ({ name: "Test", phone, email: `u${phone}@example.com`, password: `pass-${phone}` });
async function join(phone: string) {
  const { devCode } = await ok("POST", "/auth/signup/code", "", person(phone));
  return (await ok("POST", "/auth/signup", "", { ...person(phone), code: devCode })).token as string;
}
const phoneOf = (who: string) => `phone-of-${who}-0123456789`;
const register = (token: string, who: string) => ok("POST", "/me/push", token, { token: phoneOf(who) });
/** Waits for the queue to empty, then returns and forgets what each phone got. */
async function got(who: string) {
  await push.flushPush();
  const mine = sent.filter((m) => m.token === phoneOf(who)).map((m) => m.notification.title);
  sent = sent.filter((m) => m.token !== phoneOf(who));
  return mine;
}
async function place(paymentMethod: "cod" | "upi" = "cod"): Promise<any> {
  const items = [{ productId: chips, qty: 1 }], q = await ok("POST", "/cart/quote", "", { pincode: "110001", items });
  return ok("POST", "/orders", cust, { addressId, items, paymentMethod, expectedTotal: q.total, idempotencyKey: `push-key-${++n}` });
}
const status = async (id: number) => (await mod.db.one("SELECT status FROM vendor_orders WHERE id=$1", [id]))!.status;
/** As if this many minutes had passed for the order. */
const later = (id: number, minutes: number) => mod.db.run(
  "UPDATE vendor_orders SET accept_by=accept_by-make_interval(mins=>$2), remind_at=remind_at-make_interval(mins=>$2), late_at=late_at-make_interval(mins=>$2) WHERE id=$1", [id, minutes]);
const settings = { commissionBps: 1000, upiId: "shop@upi", upiName: "S", codEnabled: true, upiEnabled: true, codCollector: "vendor", paymentWindowMinutes: 30, supportPhone: "" };

const key = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey;
const account = { type: "service_account", project_id: "sukoon-test", client_email: "x@sukoon-test.iam.gserviceaccount.com", private_key: key };
const google = (pkg = "com.sukoonmart.customer", project = "sukoon-test") => ({ project_info: { project_id: project, project_number: "42" },
  client: [{ client_info: { mobilesdk_app_id: "1:42:android:a", android_client_info: { package_name: pkg } }, api_key: [{ current_key: "public-key" }] }] });
const files = (a: object, g: object) => ({ serviceAccount: JSON.stringify(a), googleServices: JSON.stringify(g) });

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  await c.query("DROP DATABASE IF EXISTS sukoon_test_push WITH (FORCE)");
  await c.query("CREATE DATABASE sukoon_test_push");
  await c.end();
  mod = await import("../src/db.js"); orders = await import("../src/services/orders.js"); push = await import("../src/services/push.js");
  await (await import("../src/migrations.js")).runMigrations();
  await mod.db.run("UPDATE settings SET cod_max_open=NULL"); // one customer orders a lot here; launch.test.ts checks the limit
  server = (await import("../src/app.js")).createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  admin = (await ok("POST", "/admin/login", "", { username: "admin", password: "test-password" })).token;
  const { email, password } = person("9000000001");
  owner = (await ok("POST", "/auth/password", "", { email, password, code: (await ok("POST", "/auth/password/code", "", { email })).devCode })).token;
  shop = await join("9000000002"); cust = await join("9111111111");
  await ok("POST", "/admin/areas", admin, { name: "CP", city: "Delhi", pincode: "110001", deliveryFee: 0, freeAbove: null, minOrder: 0, etaMinutes: 15 });
  const cat = await ok("POST", "/admin/categories", admin, { name: "Snacks" });
  shopId = (await ok("POST", "/vendor/register", shop, { storeName: "Shop2", ownerName: "S", address: "y", pincode: "110001", gstEnrolment: "07TESTENROL0001" })).vendor.id;
  await ok("POST", `/admin/vendors/${shopId}/status`, admin, { status: "approved" });
  chips = (await ok("POST", "/vendor/products", shop, { categoryId: cat.id, name: "Chips", unit: "90 g", mrp: 3000, price: 3000, stock: 100 })).id;
  await ok("PUT", "/admin/settings", admin, { ...settings, accept: { remindMinutes: 5, cancelMinutes: 30 } });
  addressId = (await ok("POST", "/addresses", cust, { label: "Home", recipient: "C", phone: "9111111111", line1: "1 St", city: "Delhi", pincode: "110001" })).id;
});
beforeEach(() => { answer = () => 200; });
after(async () => { server.close(); await push?.flushPush(); await mod.pool.end(); });

test("setup: orders work without Firebase, wrong files are refused, the key is never shown", async () => {
  const o = await place(); // nothing is set up yet
  await ok("POST", `/orders/${o.id}/cancel`, cust, {});
  await mod.db.run("DELETE FROM notifications");
  assert.deepEqual(await ok("GET", "/push/config"), { config: null });

  for (const [a, g] of [[google(), google()], [account, google("com.other.app")], [account, google(undefined, "another-project")]] as const)
    assert.equal((await call("PUT", "/admin/push", admin, files(a, g))).status, 400);
  answer = () => 403;
  assert.equal((await call("PUT", "/admin/push", admin, files(account, google()))).body.error.code, "push_failed", "not saved if Firebase refuses it");
  answer = () => 200;
  assert.equal((await call("PUT", "/admin/push", cust, files(account, google()))).status, 401);
  assert.ok(!JSON.stringify(await ok("PUT", "/admin/push", admin, files(account, google()))).includes("PRIVATE"));
  assert.deepEqual(await ok("GET", "/push/config"), { config: { projectId: "sukoon-test", appId: "1:42:android:a", apiKey: "public-key", senderId: "42" } });

  assert.equal((await call("POST", "/me/push", "", { token: phoneOf("x") })).status, 401);
  await register(owner, "owner"); await register(shop, "shop"); await register(cust, "cust");
  await ok("POST", "/admin/push/test", admin, { phone: "9111111111" });
  assert.deepEqual(await got("cust"), ["Sukoon Mart"]);
});

test("each side hears about what the other did", async () => {
  const o = await place(), vo = o.vendorOrders[0].id;
  await push.flushPush();
  const m = sent.find((x) => x.token === phoneOf("shop"))!;
  assert.equal(m.android.notification.channel_id, "new_orders");
  assert.deepEqual(m.data, { side: "shop", orderId: String(o.id) });
  assert.deepEqual(await got("shop"), ["New order"]);
  for (const s of ["accepted", "packed", "out_for_delivery", "delivered"]) await ok("POST", `/vendor/orders/${vo}/status`, shop, { status: s });
  await ok("POST", `/vendor/orders/${vo}/status`, shop, { status: "delivered" }); // a repeated tap says nothing new
  assert.deepEqual((await got("cust")).sort(), ["Delivered", "On the way", "Order accepted", "Order packed"]);
  await ok("POST", `/admin/vendor-orders/${vo}/refund`, admin, { reason: "Stale" });
  const refund = (await ok("GET", "/admin/refunds?status=pending", admin)).items[0];
  await ok("POST", `/admin/refunds/${refund.id}/resolve`, admin, { status: "processed", reference: "UTR1" });
  assert.equal((await call("POST", `/admin/refunds/${refund.id}/resolve`, admin, { status: "processed", reference: "UTR1" })).status, 404);
  assert.deepEqual((await got("cust")).sort(), ["Refund sent", "Refund started"]);

  const second = await place();
  await ok("POST", `/orders/${second.id}/cancel`, cust, {});
  assert.deepEqual((await got("shop")).sort(), ["New order", "Order cancelled"]);
  assert.deepEqual(await got("cust"), [], "nobody is told what they did themselves");
  assert.deepEqual(await got("owner"), []);
});

test("UPI: the shop hears nothing until the payment is approved", async () => {
  const o = await place("upi"), vo = o.vendorOrders[0].id;
  const pay = async (utr: string) => {
    const fd = new FormData(); fd.set("utr", utr);
    assert.equal((await realFetch(`${root}/api/v1/orders/${o.id}/payment`, { method: "POST", headers: { authorization: `Bearer ${cust}` }, body: fd })).status, 200);
    return (await ok("GET", "/admin/payments?status=submitted", admin)).items[0].id;
  };
  await ok("POST", `/admin/payments/${await pay("111111111111")}/review`, admin, { approve: false, note: "Not found" });
  assert.deepEqual(await got("shop"), []);
  assert.deepEqual(await got("cust"), ["Payment not accepted"]);
  assert.equal((await mod.db.one("SELECT accept_by FROM vendor_orders WHERE id=$1", [vo]))!.acceptBy, null, "the shop's time has not started");
  await ok("POST", `/admin/payments/${await pay("222222222222")}/review`, admin, { approve: true });
  assert.deepEqual(await got("shop"), ["New order"]);
  assert.deepEqual(await got("cust"), ["Payment confirmed"]);

  // Never accepted: cancelled, stock returned, and the money waits under Refunds.
  const before = (await mod.db.one("SELECT stock FROM products WHERE id=$1", [chips]))!.stock;
  await later(vo, 31);
  assert.deepEqual(await orders.chaseShops(), { reminded: 1, cancelled: 0 }, "a reminder always comes first, even if the server slept");
  await later(vo, 3);
  assert.deepEqual(await orders.chaseShops(), { reminded: 0, cancelled: 1 });
  assert.equal(await status(vo), "cancelled");
  assert.equal((await mod.db.one("SELECT stock FROM products WHERE id=$1", [chips]))!.stock, before + 1);
  assert.equal((await mod.db.one("SELECT amount FROM refunds WHERE vendor_order_id=$1 AND status='pending'", [vo]))!.amount, 3000);
  assert.deepEqual(await got("cust"), ["Order cancelled"]);
  await got("shop"); await got("owner");
});

test("late orders: the shop is rung again, you are told once, accepting stops it", async () => {
  const o = await place(), vo = o.vendorOrders[0].id;
  await got("shop");
  assert.deepEqual(await orders.chaseShops(), { reminded: 0, cancelled: 0 });
  await later(vo, 5);
  assert.deepEqual(await orders.chaseShops(), { reminded: 1, cancelled: 0 });
  assert.deepEqual(await orders.chaseShops(), { reminded: 0, cancelled: 0 }, "not again until the next five minutes");
  assert.deepEqual(await got("shop"), ["Order still waiting"]);
  assert.deepEqual(await got("owner"), ["A shop is not answering"]);
  assert.equal((await ok("GET", "/admin/dashboard", admin)).lateOrders, 1);
  assert.deepEqual((await ok("GET", "/admin/orders?status=late", admin)).items.map((x: any) => x.id), [o.id]);
  await later(vo, 5);
  await orders.chaseShops();
  assert.deepEqual(await got("shop"), ["Order still waiting"]);
  assert.deepEqual(await got("owner"), []);

  await ok("POST", `/vendor/orders/${vo}/status`, shop, { status: "accepted" });
  await later(vo, 60);
  assert.deepEqual(await orders.chaseShops(), { reminded: 0, cancelled: 0 });
  assert.equal(await status(vo), "accepted");
  assert.equal((await ok("GET", "/admin/dashboard", admin)).lateOrders, 0);
  await got("cust");
});

test("late orders: cancelling can be turned off, and old orders are left alone", async () => {
  assert.equal((await call("PUT", "/admin/settings", admin, { ...settings, accept: { remindMinutes: 10, cancelMinutes: 10 } })).status, 400);
  await ok("PUT", "/admin/settings", admin, { ...settings, accept: { remindMinutes: 5, cancelMinutes: null } });
  await ok("PUT", "/admin/settings", admin, settings); // an older admin panel leaves these out
  assert.equal((await ok("GET", "/admin/settings", admin)).acceptCancelMinutes, null);
  const vo = (await place()).vendorOrders[0].id;
  await later(vo, 5); await orders.chaseShops();
  await later(vo, 300);
  assert.deepEqual(await orders.chaseShops(), { reminded: 1, cancelled: 0 });
  await later(vo, 300);
  assert.deepEqual(await orders.chaseShops(), { reminded: 0, cancelled: 0 }, "reminders stop after two hours");
  assert.equal(await status(vo), "placed");

  await ok("PUT", "/admin/settings", admin, { ...settings, accept: { remindMinutes: 5, cancelMinutes: 30 } });
  const old = (await place()).vendorOrders[0].id;
  await mod.db.run("UPDATE vendor_orders SET accept_by=NULL, remind_at=NULL, created_at=now()-interval '9 days' WHERE id=$1", [old]); // as the update leaves them
  assert.deepEqual(await orders.chaseShops(), { reminded: 0, cancelled: 0 });
  await got("shop"); await got("owner"); await got("cust");
});

test("phones: logging out stops notifications, removed apps are forgotten, failures are tried again", async () => {
  const second = (await ok("POST", "/auth/login", "", { login: "9000000002", password: "pass-9000000002" })).token;
  await register(second, "tablet");
  await place();
  assert.deepEqual([await got("shop"), await got("tablet")], [["New order"], ["New order"]]);
  await ok("POST", "/auth/logout", second);
  await place();
  assert.deepEqual([await got("shop"), await got("tablet")], [["New order"], []]);

  // The next person to log in on a phone takes it over.
  const other = await join("9222222222");
  await register(other, "shop");
  await place();
  assert.deepEqual(await got("shop"), []);
  await register(shop, "shop");

  answer = () => 503;
  await place();
  assert.deepEqual(await got("shop"), []);
  answer = () => 200;
  await mod.db.run("UPDATE notifications SET next_try_at=now()");
  assert.deepEqual(await got("shop"), ["New order"]);
  await mod.db.run("UPDATE notifications SET next_try_at=now()");
  assert.deepEqual(await got("shop"), [], "sent once");

  answer = () => 404;
  await place(); await push.flushPush();
  assert.equal((await mod.db.one("SELECT count(*) n FROM sessions WHERE push_token=$1", [phoneOf("shop")]))!.n, 0);
});

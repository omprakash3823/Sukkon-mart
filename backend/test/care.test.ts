import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { deflateRawSync } from "node:zlib";
import pg from "pg";

const base = process.env.TEST_DATABASE_SERVER ?? "postgres://sukoon:sukoon@127.0.0.1:5544";
Object.assign(process.env, {
  NODE_ENV: "test", DATABASE_URL: `${base}/sukoon_test_care`, UPLOAD_DIR: "./uploads/test", ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "test-password",
  OWNER_PHONE: "9000000001", OWNER_EMAIL: "u9000000001@example.com", MAIL_FROM: "", SMTP_HOST: "", BREVO_API_KEY: "",
});

let server: Server, root: string, mod: typeof import("../src/db.js");
let admin = "", shop = "", shop2 = "", cust = "", rider = "", other = "", shopId = 0, fashion = 0, dairy = 0, addressId = 0, n = 0;
let red = 0, blue = 0, milk = 0;
async function call(method: string, p: string, token = "", body?: unknown) {
  const form = body instanceof FormData;
  const r = await fetch(`${root}/api/v1${p}`, { method, headers: { authorization: `Bearer ${token}`, ...(form ? {} : { "content-type": "application/json" }) }, body: form ? body : body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: r.headers.get("content-type")?.includes("json") ? ((await r.json()) as any) : await r.arrayBuffer() };
}
async function ok(method: string, p: string, token = "", body?: unknown) {
  const r = await call(method, p, token, body);
  assert.ok(r.status < 300, `${method} ${p} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
const code = async (...a: Parameters<typeof call>) => (await call(...a)).body.error?.code;
const person = (phone: string) => ({ name: `P${phone.slice(-1)} Kumar`, phone, email: `u${phone}@example.com`, password: `pass-${phone}` });
async function join(phone: string) {
  const { devCode } = await ok("POST", "/auth/signup/code", "", person(phone));
  return (await ok("POST", "/auth/signup", "", { ...person(phone), code: devCode })).token as string;
}
const pin = "pincode=110001";
const find = async (q: string) => (await ok("GET", `/products?${pin}&${q}`)) as { items: any[]; brands: string[] };
const names = async (q: string) => (await find(q)).items.map((p) => p.name);
type Line = { productId: number; qty: number };
async function place(items: Line[], more: Record<string, unknown> = {}, token = cust) {
  const q = await ok("POST", "/cart/quote", token, { pincode: "110001", items, couponCode: more.couponCode });
  return call("POST", "/orders", token, { addressId, items, paymentMethod: "cod", expectedTotal: q.total, idempotencyKey: `care-key-${++n}`, ...more });
}
async function placed(items: Line[], more: Record<string, unknown> = {}) {
  const r = await place(items, more);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
const step = (id: number, ...to: string[]) => to.reduce(async (p, status) => { await p; await ok("POST", `/admin/vendor-orders/${id}/status`, admin, { status }); }, Promise.resolve());
const deliver = (id: number) => step(id, "accepted", "packed", "out_for_delivery", "delivered");
const sums = async (table: string, voId: number) => Object.fromEntries((await mod.db.many(`SELECT type, sum(amount) AS amount FROM ${table} WHERE vendor_order_id=$1 GROUP BY type`, [voId])).map((r) => [r.type, r.amount]));
const stockOf = async (id: number) => (await mod.db.one("SELECT stock FROM products WHERE id=$1", [id]))!.stock;
const settings = { commissionBps: 1000, upiId: "shop@upi", upiName: "S", codEnabled: true, upiEnabled: true, codCollector: "vendor", paymentWindowMinutes: 30, supportPhone: "" };
const shirt = (more = {}) => ({ categoryId: fashion, name: "Cotton Shirt", unit: "M", color: "Red", brand: "Acme", mrp: 100000, price: 80000, stock: 50, ...more });

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  await c.query("DROP DATABASE IF EXISTS sukoon_test_care WITH (FORCE)");
  await c.query("CREATE DATABASE sukoon_test_care");
  await c.end();
  mod = await import("../src/db.js");
  await (await import("../src/migrations.js")).runMigrations();
  server = (await import("../src/app.js")).createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  admin = (await ok("POST", "/admin/login", "", { username: "admin", password: "test-password" })).token;
  shop = await join("9000000002"); shop2 = await join("9000000003"); cust = await join("9111111111"); rider = await join("9222222222"); other = await join("9333333333");
  await ok("POST", "/admin/areas", admin, { name: "CP", city: "Delhi", pincode: "110001", deliveryFee: 2000, freeAbove: null, minOrder: 100, etaMinutes: 15 });
  fashion = (await ok("POST", "/admin/categories", admin, { name: "Fashion" })).id;
  dairy = (await ok("POST", "/admin/categories", admin, { name: "Dairy", isFood: true })).id;
  for (const [t, name] of [[shop, "Shop One"], [shop2, "Shop Two"]] as const) {
    const id = (await ok("POST", "/vendor/register", t, { storeName: name, ownerName: "S", address: "y", pincode: "110001", fssai: "12345678901234", gstEnrolment: `07TESTENROL000${t === shop ? 1 : 2}` })).vendor.id;
    await ok("POST", `/admin/vendors/${id}/status`, admin, { status: "approved" });
    if (t === shop) shopId = id;
  }
  await ok("PUT", "/admin/settings", admin, { ...settings, deliveryCode: true, accept: { remindMinutes: 5, cancelMinutes: null }, cod: { phoneCheck: "off", maxOpen: null, maxAmount: null } });
  addressId = (await ok("POST", "/addresses", cust, { label: "Home", recipient: "C", phone: "9111111111", line1: "1 St", city: "Delhi", pincode: "110001", lat: 28.63, lng: 77.22 })).id;
});
after(async () => { server.close(); await mod.pool.end(); });

const notes = (phone: string, side = "customer") => mod.db.many("SELECT n.title, n.body, n.ring, n.product_id FROM notifications n JOIN users u ON u.id=n.user_id WHERE u.phone=$1 AND n.side=$2 ORDER BY n.id", [phone, side]);
const titles = async (phone: string, side = "customer") => (await notes(phone, side)).map((x) => x.title);
const clear = () => mod.db.run("DELETE FROM notifications");
const vo = async (id: number) => (await mod.db.one("SELECT * FROM vendor_orders WHERE id=$1", [id]))!;

test("you hear about a new shop and a payment to check, and the shop hears your decision", async () => {
  milk = (await ok("POST", "/vendor/products", shop, { categoryId: dairy, name: "Fresh Milk", unit: "1 L", mrp: 10000, price: 10000, stock: 8, images: [] })).id;
  assert.deepEqual((await titles("9000000001", "shop")).filter((x) => x === "New shop to check").length, 2);
  assert.deepEqual(await titles("9000000002", "shop"), ["Your shop is approved"]);
  await clear();
  await ok("POST", `/admin/vendors/${shopId}/status`, admin, { status: "approved" });
  assert.deepEqual(await titles("9000000002", "shop"), [], "nothing changed, so no news");
  const o = await placed([{ productId: milk, qty: 1 }], { paymentMethod: "upi" });
  const form = new FormData(); form.set("utr", "123456789012");
  await ok("POST", `/orders/${o.id}/payment`, cust, form);
  assert.deepEqual((await notes("9000000001", "shop")).map((x) => [x.title, x.ring]), [["Payment to check", true]]);

  // Cancelled after paying: the app asks where the money should go.
  const { id } = (await ok("GET", "/admin/payments?status=submitted", admin)).items[0];
  await ok("POST", `/admin/payments/${id}/review`, admin, { approve: true, note: "" });
  await ok("POST", `/orders/${o.id}/cancel`, cust, { reason: "x" });
  assert.equal((await ok("GET", `/orders/${o.id}`, cust)).needsRefundUpi, true);
  assert.match((await notes("9111111111")).at(-1)!.body, /add your UPI ID/);
  assert.equal(await code("PUT", "/me/refund-upi", cust, { upi: "nonsense" }), "validation");
  assert.equal((await ok("PUT", "/me/refund-upi", cust, { upi: "cust@bank" })).refundUpi, "cust@bank");
  const me = await ok("GET", "/me", cust);
  assert.deepEqual([me.refundUpi, me.wantsOffers], ["cust@bank", true]); // the profile page shows what was saved
  assert.equal((await ok("GET", `/orders/${o.id}`, cust)).needsRefundUpi, false);
  assert.equal((await ok("GET", "/admin/refunds", admin)).items[0].refundUpi, "cust@bank");
});

test("bank account of a shop: all or nothing, kept by older apps, and a change is told", async () => {
  await clear();
  const base = { storeName: "Shop One", ownerName: "S", address: "y", pincode: "110001", fssai: "12345678901234" };
  assert.equal(await code("PUT", "/vendor/me", shop, { ...base, bank: { holder: "S", account: "123456789", ifsc: "" } }), "validation");
  assert.equal(await code("PUT", "/vendor/me", shop, { ...base, bank: { holder: "S", account: "123456789", ifsc: "SBIN123" } }), "validation");
  const { vendor } = await ok("PUT", "/vendor/me", shop, { ...base, bank: { holder: "S Kumar", account: "123456789", ifsc: "sbin0001234" } });
  assert.deepEqual([vendor.bankHolder, vendor.bankAccount, vendor.bankIfsc], ["S Kumar", "123456789", "SBIN0001234"]);
  assert.deepEqual(await titles("9000000002", "shop"), ["Payout details changed"]);
  assert.equal((await ok("PUT", "/vendor/me", shop, base)).vendor.bankAccount, "123456789", "an app that does not know the field leaves it alone");
  assert.equal((await titles("9000000002", "shop")).length, 1);
  const seen = JSON.stringify(await ok("GET", `/products/${milk}`)) + JSON.stringify(await ok("GET", "/orders", cust));
  assert.ok(!seen.includes("123456789\"") && !seen.includes("SBIN0001234"), "customers never see it");
});

test("low stock is told once when it gets low and once when it is gone", async () => {
  await clear();
  for (const qty of [2, 1, 1]) await placed([{ productId: milk, qty }]); // 8 -> 6 -> 5 -> 4
  const low = async () => (await notes("9000000002", "shop")).filter((x) => x.productId === milk).map((x) => [x.title, x.body]);
  assert.deepEqual(await low(), [["Running low", "Fresh Milk, 1 L: 5 left"]]);
  await placed([{ productId: milk, qty: 4 }]);
  assert.deepEqual((await low()).at(-1), ["Sold out", "Fresh Milk, 1 L: 0 left"]);
  await ok("POST", `/vendor/products/${milk}/stock`, shop, { delta: 90 });
});

test("a delivery that did not succeed goes back to the shop, then out again or cancelled", async () => {
  await ok("POST", "/vendor/riders", shop, { phone: "9222222222", name: "Ravi" });
  const [d] = await ok("GET", "/vendor/riders", shop);
  await ok("POST", `/vendor/riders/${d.id}/rate`, shop, { payPerDelivery: 3000 });
  const o = await placed([{ productId: milk, qty: 2 }]), id = o.vendorOrders[0].id, before = await stockOf(milk);
  await step(id, "accepted");
  await ok("POST", `/vendor/orders/${id}/rider`, shop, { riderId: d.id });
  assert.equal(await code("POST", `/rider/orders/${id}/failed`, rider, { problem: "not_home" }), "bad_status", "not on the way yet");
  assert.deepEqual(await ok("POST", "/rider/place", rider, { lat: 28.6, lng: 77.2 }), { active: false }, "no order on the way, so nothing is stored");
  await step(id, "packed", "out_for_delivery");
  const firstCode = (await vo(id)).deliveryCode;

  // Where the rider is: only this customer, only now.
  assert.deepEqual(await ok("POST", "/rider/place", rider, { lat: 28.6, lng: 77.2 }), { active: true });
  await mod.db.run("UPDATE vendors SET lat=28.63, lng=77.21 WHERE id=(SELECT vendor_id FROM vendor_orders WHERE id=$1)", [id]);
  const part = (await ok("GET", `/orders/${o.id}`, cust)).vendorOrders[0], place = part.rider.place;
  assert.deepEqual([place.lat, place.lng], [28.6, 77.2]);
  assert.deepEqual([part.storeLat, part.storeLng], [28.63, 77.21], "the live map shows the shop");
  await mod.db.run("UPDATE rider_places SET seen_at = now() - interval '20 minutes'");
  assert.equal((await ok("GET", `/orders/${o.id}`, cust)).vendorOrders[0].rider.place, null, "an old place is not shown");
  await ok("POST", "/rider/place", rider, { lat: 28.6, lng: 77.2 });

  await clear();
  assert.equal(await code("POST", `/rider/orders/${id}/failed`, other, { problem: "not_home" }), "not_found");
  assert.equal(await code("POST", `/rider/orders/${id}/failed`, rider, { problem: "other" }), "validation", "say what happened");
  await ok("POST", `/rider/orders/${id}/failed`, rider, { problem: "not_home" });
  await ok("POST", `/rider/orders/${id}/failed`, rider, { problem: "not_home" }); // a double tap
  const back = await vo(id);
  assert.deepEqual([back.status, back.deliveryProblem, back.failedDeliveries, back.deliveryCode], ["packed", "not_home", 1, null]);
  assert.equal((await mod.db.many("SELECT 1 FROM rider_places")).length, 0, "the place is forgotten");
  assert.deepEqual(await titles("9111111111"), ["We could not deliver your order"]);
  assert.deepEqual(await titles("9000000002", "shop"), ["Not delivered"]);
  assert.deepEqual((await ok("GET", "/admin/orders?status=failed", admin)).items.map((x: any) => x.id), [o.id]);
  assert.equal((await ok("GET", "/admin/dashboard", admin)).notDelivered, 1);
  const item = (await ok("GET", `/vendor/orders/${id}`, shop)).items[0];
  assert.equal(await code("POST", `/vendor/orders/${id}/remove-items`, shop, { items: [{ id: item.id, qty: 1 }], subtotal: 20000, outOfStock: false, reason: "x" }), "has_bill");

  await mod.db.run("UPDATE settings SET pickup_check=false"); // the way without it; experience.test.ts has the other
  await ok("POST", `/rider/orders/${id}/status`, rider, { status: "out_for_delivery" });
  const second = await vo(id);
  assert.ok(second.deliveryProblem === null && second.deliveryCode && firstCode);
  await ok("POST", `/rider/orders/${id}/status`, rider, { status: "delivered", code: second.deliveryCode });
  assert.equal((await mod.db.many("SELECT 1 FROM invoices WHERE vendor_order_id=$1 AND kind='invoice' AND seller='shop'", [id])).length, 1, "still one bill");

  // What the rider earned.
  const jobs = await ok("GET", "/rider", rider);
  assert.deepEqual([jobs.payDue, jobs.cash], [3000, 22000]);
  assert.equal(await code("POST", `/vendor/riders/${d.id}/pay`, shop, { amount: 3001, note: "UPI" }), "too_much");
  assert.equal(await code("POST", `/vendor/riders/${d.id}/pay`, shop2, { amount: 100, note: "UPI" }), "not_found");
  await ok("POST", `/vendor/riders/${d.id}/pay`, shop, { amount: 1000, note: "UPI 77" });
  const pay = await ok("GET", "/rider/earnings", rider);
  assert.deepEqual([pay.due, pay.today, pay.items.map((x: any) => x.amount)], [2000, 3000, [-1000, 3000]]);

  // Refused at the door and cancelled: stock is back, no money is booked.
  const r = await placed([{ productId: milk, qty: 1 }]), rid = r.vendorOrders[0].id;
  await step(rid, "accepted", "packed", "out_for_delivery");
  await ok("POST", `/vendor/orders/${rid}/failed`, shop, { problem: "refused", note: "" });
  await ok("POST", `/vendor/orders/${rid}/cancel`, shop, { reason: "Refused" });
  assert.equal(await stockOf(milk), before);
  assert.deepEqual(await sums("vendor_ledger", rid), {});
  assert.equal((await ok("GET", "/admin/customers?q=9111111111", admin)).items[0].refused, 1);
});

test("ordering from a closed shop for a time when it is open", async () => {
  // Indian time now, to choose hours that are surely closed now and open later.
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  const h = (x: number) => `${String((x + 24) % 24).padStart(2, "0")}:00`, opens = (hour + 2) % 24;
  const start = Math.min(opens + 1, 22) > opens ? opens + 1 : 0;
  await ok("POST", "/vendor/me/hours", shop, { opens: h(opens), closes: h(opens + 8) });
  const lines = [{ productId: milk, qty: 1 }], quote = (more = {}) => ok("POST", "/cart/quote", cust, { pincode: "110001", items: lines, ...more });
  let q = await quote();
  assert.deepEqual([q.needsSlot, q.canCheckout], [false, false], "no delivery times, so there is nothing to choose");
  await ok("POST", "/admin/slots", admin, { startTime: h(start), endTime: `${h(start).slice(0, 2)}:59`, maxOrders: null, isActive: true });
  const closedAt = (opens + 12) % 24;
  await ok("POST", "/admin/slots", admin, { startTime: h(closedAt), endTime: `${h(closedAt).slice(0, 2)}:59`, maxOrders: null, isActive: true });
  q = await quote();
  assert.deepEqual([q.needsSlot, q.canCheckout, q.items[0].product.vendorTakesLater], [true, false, true]);
  assert.ok(q.subtotal > 0 && q.total >= q.subtotal, "the bill is right before a time is chosen");
  const { slots } = await ok("GET", "/checkout/options");
  const at = (time: number) => { const s = slots.find((x: any) => new Date(x.startsAt).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }) === String(time).padStart(2, "0")); return { id: s.id, date: s.date }; };
  const good = at(start), bad = at(closedAt);
  assert.match((await quote({ slot: bad })).items[0].problem, /closed at this delivery time/);
  q = await quote({ slot: good });
  assert.deepEqual([q.canCheckout, q.items[0].problem], [true, null]);
  const order = (slot: unknown, key: string) => call("POST", "/orders", cust, { addressId, items: lines, paymentMethod: "cod", expectedTotal: 12000, idempotencyKey: key, slot });
  assert.equal((await order(null, "later-none")).body.error.code, "cart_changed");
  assert.equal((await order(bad, "later-bad1")).body.error.code, "cart_changed");
  await clear();
  const o = await order(good, "later-good");
  assert.equal(o.status, 201, JSON.stringify(o.body));
  const id = o.body.vendorOrders[0].id, { chaseShops } = await import("../src/services/orders.js");
  assert.deepEqual((await notes("9000000002", "shop")).filter((x) => !x.productId).map((x) => [x.title, x.ring]), [["New order for later", false]]);
  assert.deepEqual([(await vo(id)).acceptBy, (await vo(id)).remindAt], [null, null], "the clock does not run while the shop is closed");
  assert.deepEqual(await chaseShops(), { reminded: 0, cancelled: 0 });
  // The shop opens.
  await ok("POST", "/vendor/me/hours", shop, { opens: null, closes: null });
  await mod.db.run("UPDATE vendor_orders SET ring_at = now() - interval '1 minute' WHERE id=$1", [id]);
  await chaseShops(); await chaseShops();
  assert.deepEqual((await notes("9000000002", "shop")).filter((x) => x.ring).map((x) => x.title), ["New order"], "rings once");
  assert.ok((await vo(id)).remindAt);
  // Closed by hand stays closed, for later too.
  await ok("POST", "/vendor/me/open", shop, { isOpen: false });
  assert.match((await quote({ slot: good })).items[0].problem, /closed/);
  await ok("POST", "/vendor/me/open", shop, { isOpen: true });
});

test("inviting a friend, and paying with the wallet", async () => {
  const wallet = async (t: string) => ok("GET", "/me/wallet", t);
  assert.equal((await wallet(cust)).invite, null, "off until you set a reward");
  const referral = { reward: 5000, welcome: 4000, minOrder: 10000, walletMaxBps: 5000 };
  await ok("PUT", "/admin/settings", admin, { ...settings, referral });
  const { invite } = await wallet(cust);
  assert.match(invite.code, /^[A-Z2-9]{7}$/);
  assert.equal((await wallet(cust)).invite.code, invite.code);
  assert.equal(await code("POST", "/auth/signup/code", "", { ...person("9444444444"), referralCode: "WRONG99" }), "referral_code");
  const p = { ...person("9444444444"), referralCode: invite.code.toLowerCase() }, { devCode } = await ok("POST", "/auth/signup/code", "", p);
  const friend = (await ok("POST", "/auth/signup", "", { ...p, code: devCode })).token;
  const home = (await ok("POST", "/addresses", friend, { label: "Home", recipient: "F", phone: "9444444444", line1: "2 St", city: "Delhi", pincode: "110001" })).id;
  const first = await place([{ productId: milk, qty: 1 }], { addressId: home }, friend);
  assert.equal((await wallet(cust)).balance, 0, "nothing before it is delivered");
  await deliver(first.body.vendorOrders[0].id);
  assert.deepEqual([(await wallet(cust)).balance, (await wallet(friend)).balance], [5000, 4000]);
  assert.ok(!JSON.stringify((await wallet(cust)).entries).includes("SM1"), "the friend's order stays private");
  await deliver((await place([{ productId: milk, qty: 1 }], { addressId: home }, friend)).body.vendorOrders[0].id);
  assert.equal((await wallet(cust)).balance, 5000, "only for the first order");

  // 3 x 100 + 20 delivery; the wallet has 50.
  const lines = [{ productId: milk, qty: 3 }], q = await ok("POST", "/cart/quote", cust, { pincode: "110001", items: lines, useWallet: true });
  assert.deepEqual([q.wallet, q.walletUsable, q.total], [5000, 5000, 27000]);
  assert.equal((await ok("POST", "/cart/quote", cust, { pincode: "110001", items: [{ productId: milk, qty: 1 }], useWallet: false })).wallet, 0);
  const pay = { useWallet: true, expectedTotal: 27000 };
  const both = await Promise.all([place(lines, pay), place(lines, pay)]); // the same money twice at once
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  const o = both.find((r) => r.status === 201)!.body, id = o.vendorOrders[0].id;
  assert.deepEqual([o.total, o.wallet, (await wallet(cust)).balance], [27000, 5000, 0]);
  await step(id, "accepted");
  // One of three is not there: a third of the wallet money comes back, and the customer pays the rest less.
  await ok("POST", `/vendor/orders/${id}/remove-items`, shop, { items: [{ id: (await ok("GET", `/vendor/orders/${id}`, shop)).items[0].id, qty: 1 }], subtotal: 30000, outOfStock: false, reason: "Gone" });
  assert.deepEqual([(await vo(id)).wallet, (await vo(id)).total, (await wallet(cust)).balance], [3333, 18667, 1667]);
  await step(id, "packed", "out_for_delivery", "delivered");
  assert.deepEqual(await sums("platform_ledger", id), { commission: 2000, delivery_fee: 2000, wallet: -3333 });
  assert.equal((await sums("vendor_ledger", id)).sale, 20000, "the shop earns the full price");
  await ok("POST", `/admin/vendor-orders/${id}/refund`, admin, { reason: "Bad" });
  const refund = (await mod.db.one("SELECT amount FROM refunds WHERE vendor_order_id=$1", [id]))!.amount;
  assert.deepEqual([refund, (await wallet(cust)).balance], [18667, 5000], "money to the bank, wallet money to the wallet");
  assert.deepEqual(Object.values(await sums("platform_ledger", id)).reduce((a: number, b) => a + Number(b), 0), 0);

  // Cancelled: all of it comes back. By hand: never below zero.
  const c = await placed(lines, pay);
  await ok("POST", `/orders/${c.id}/cancel`, cust, { reason: "x" });
  assert.equal((await wallet(cust)).balance, 5000);
  const uid = (await ok("GET", "/me", cust)).id;
  assert.equal(await code("POST", `/admin/customers/${uid}/wallet`, admin, { amount: -5001, note: "x" }), "too_much");
  await ok("POST", `/admin/customers/${uid}/wallet`, admin, { amount: 100, note: "Sorry" });
  assert.equal((await ok("GET", "/admin/customers?q=9111111111", admin)).items[0].wallet, 5100);
});

test("a message to all customers, and the list in the app", async () => {
  await clear();
  await ok("PUT", "/me/offers", other, { on: false });
  const all = (await ok("POST", "/admin/broadcasts/reach", admin, { pincodes: [] })).people;
  assert.equal((await ok("POST", "/admin/broadcasts/reach", admin, { pincodes: ["110001"] })).people, 2, "who has an address there");
  const msg = { title: "Diwali offer", body: "20% off", productId: milk };
  assert.equal((await ok("POST", "/admin/broadcasts", admin, msg)).people, all);
  assert.equal(await code("POST", "/admin/broadcasts", admin, msg), "already_sent");
  assert.equal(await code("POST", "/admin/broadcasts", admin, { title: "Far", body: "Away", pincodes: ["999999"] }), "nobody");
  assert.deepEqual(await titles("9333333333"), [], "switched off");
  const list = await ok("GET", "/me/notifications", cust);
  assert.deepEqual(list.items.map((x: any) => [x.title, x.productId, x.seen]), [["Diwali offer", milk, false]]);
  assert.equal((await ok("GET", "/me/notifications/unread", cust)).customer, 1);
  assert.equal((await ok("POST", "/me/notifications/seen", cust, { side: "customer", upTo: list.items[0].id })).customer, 0);
  assert.equal((await ok("GET", "/admin/broadcasts", admin))[0].seen, 1);
  await ok("POST", "/admin/staff", admin, { username: "ravi", name: "Ravi", role: "orders", password: "first-password" });
  const t = (await ok("POST", "/admin/login", "", { username: "ravi", password: "first-password" })).token;
  await ok("POST", "/admin/password", t, { current: "first-password", password: "second-password" });
  assert.equal(await code("POST", "/admin/broadcasts", t, msg), "not_allowed");
  assert.equal(await code("POST", `/admin/customers/1/wallet`, t, { amount: 100, note: "x" }), "not_allowed");
});

test("deleting an account also removes the new personal details", async () => {
  const uid = (await ok("GET", "/me", cust)).id;
  await mod.db.run("UPDATE vendor_orders SET status='cancelled' WHERE status IN ('placed','accepted','packed')");
  await mod.db.run("UPDATE refunds SET status='processed' WHERE status='pending'");
  await ok("POST", "/me/delete", cust, { password: "pass-9111111111" });
  const u = (await mod.db.one("SELECT refund_upi, referral_code, (SELECT count(*) FROM wallet_ledger WHERE user_id=users.id) AS w FROM users WHERE id=$1", [uid]))!;
  assert.deepEqual([u.refundUpi, u.referralCode, u.w], ["", null, 0]);
});

test("the customer website opens, and has the same Hindi as the app", async () => {
  const page = await fetch(root), html = await page.text();
  assert.equal(page.status, 200);
  for (const [, file] of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) assert.equal((await fetch(root + file)).status, 200, file);
  for (const file of ["/sw.js", "/shop/lib.js", "/shop/shop.js", "/shop/account.js", "/shop/icon-512.png"]) assert.equal((await fetch(root + file)).status, 200, file);
  assert.match(page.headers.get("content-security-policy")!, /script-src 'self'/);
  const { build, TARGET } = await import("../scripts/hindi.mjs" as string);
  assert.equal(readFileSync(TARGET, "utf8"), build(), "run: npm run hindi");
});

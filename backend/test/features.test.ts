import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { deflateRawSync } from "node:zlib";
import pg from "pg";

const base = process.env.TEST_DATABASE_SERVER ?? "postgres://sukoon:sukoon@127.0.0.1:5544";
Object.assign(process.env, {
  NODE_ENV: "test", DATABASE_URL: `${base}/sukoon_test_features`, UPLOAD_DIR: "./uploads/test", ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "test-password",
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
  return call("POST", "/orders", token, { addressId, items, paymentMethod: "cod", expectedTotal: q.total, idempotencyKey: `features-key-${++n}`, ...more });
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
  await c.query("DROP DATABASE IF EXISTS sukoon_test_features WITH (FORCE)");
  await c.query("CREATE DATABASE sukoon_test_features");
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
  await ok("PUT", "/admin/settings", admin, { ...settings, deliveryCode: true, accept: { remindMinutes: 5, cancelMinutes: null } });
  const pinned = { label: "Home", recipient: "C", phone: "9111111111", line1: "House 55, Jai Prakash Nagar", area: "Jai Prakash Nagar", city: "Delhi", pincode: "110001", lat: 28.63, lng: 77.22 };
  const saved = await ok("POST", "/addresses", cust, pinned);
  assert.deepEqual([saved.line1, saved.area], [pinned.line1, pinned.area]);
  assert.equal((await ok("PUT", `/addresses/${saved.id}`, cust, { ...pinned, area: undefined })).area, "", "the website sends only the whole line");
  await ok("DELETE", `/addresses/${saved.id}`, cust);
  addressId = (await ok("POST", "/addresses", cust, { label: "Home", recipient: "C", phone: "9111111111", line1: "1 St", city: "Delhi", pincode: "110001", lat: 28.63, lng: 77.22 })).id;
});
after(async () => { server.close(); await mod.pool.end(); });

test("sizes and colours: one card, own price and stock, shared details", async () => {
  red = (await ok("POST", "/vendor/products", shop, shirt({ images: ["/uploads/a.jpg", "/uploads/b.jpg"] }))).id;
  blue = (await ok("POST", "/vendor/products", shop, shirt({ groupId: red, unit: "L", color: "Blue", price: 70000, description: "Soft", stock: 5 }))).id;
  assert.equal(await code("POST", "/vendor/products", shop, shirt({ groupId: red, unit: "l", color: "blue" })), "option_exists");
  assert.equal(await code("POST", "/vendor/products", shop2, shirt({ groupId: red, unit: "XL" })), "not_found", "not another shop's product");
  const { items } = await find("q=shirt");
  assert.deepEqual(items.map((p) => [p.id, p.options, p.price]), [[blue, 2, 70000]], "the cheapest one stands for both");
  const page = await ok("GET", `/products/${red}`);
  assert.deepEqual(page.variants.map((v: any) => [v.id, v.color, v.unit]), [[blue, "Blue", "L"], [red, "Red", "M"]]);
  assert.deepEqual([page.images.length, page.description, page.brand], [2, "Soft", "Acme"], "the description followed to the other size");
  const old = shirt({ name: "Cotton Shirt New" }) as any; delete old.color; delete old.brand; // an older app does not send these
  const saved = await ok("PUT", `/vendor/products/${red}`, shop, old);
  assert.deepEqual([saved.color, saved.brand, saved.images.length], ["Red", "Acme", 2]);
  assert.equal((await ok("GET", `/products/${blue}`)).name, "Cotton Shirt New");
  const o = await placed([{ productId: blue, qty: 1 }, { productId: red, qty: 2 }]);
  assert.deepEqual(o.vendorOrders[0].items.map((i: any) => i.unit).sort(), ["Blue, L", "Red, M"]);
  assert.deepEqual([await stockOf(blue), await stockOf(red)], [4, 48]);
  await ok("POST", `/orders/${o.id}/cancel`, cust, {});
  assert.deepEqual([await stockOf(blue), await stockOf(red)], [5, 50]);
});

test("search: Hindi words, spelling mistakes, sorting and filters", async () => {
  const add = (name: string, more = {}) => ok("POST", "/vendor/products", shop, { categoryId: dairy, name, unit: "1 L", mrp: 7000, price: 6000, stock: 10, ...more });
  milk = (await add("Fresh Milk", { brand: "Amul" })).id;
  await add("Butter", { brand: "Amul", price: 3000 }); await add("Curd", { brand: "Verka", price: 7000 }); await add("Biscuit", { unit: "100 g", price: 1000, mrp: 1000, stock: 0 });
  for (const q of ["doodh", "दूध", "MILK", "amul doodh", "milks", "fresh mlik"]) assert.deepEqual(await names(`q=${encodeURIComponent(q)}`), ["Fresh Milk"], q);
  assert.deepEqual(await names("q=biscit"), ["Biscuit"]);
  assert.deepEqual(await names("q=xq"), []); assert.deepEqual(await names("q=motorcycle"), []); assert.deepEqual(await names("q=100%25"), []);
  const d = `categoryId=${dairy}`;
  assert.deepEqual(await names(`${d}&sort=price_low`), ["Butter", "Fresh Milk", "Curd", "Biscuit"], "sold out comes last");
  assert.deepEqual(await names(`${d}&sort=price_high&inStock=true`), ["Curd", "Fresh Milk", "Butter"]);
  assert.deepEqual(await names(`${d}&sort=discount&minDiscount=10`), ["Butter", "Fresh Milk"]);
  assert.deepEqual(await names(`${d}&minPrice=2000&maxPrice=6000&sort=price_low`), ["Butter", "Fresh Milk"]);
  const verka = await find(`${d}&brand=verka`);
  assert.deepEqual([verka.items.map((p) => p.name), verka.brands], [["Curd"], ["Amul", "Verka"]], "the other brands can still be chosen");
  for (const s of ["rating", "newest", "relevance", "rubbish"]) assert.equal((await names(`${d}&sort=${s}`)).length, 4);
  assert.deepEqual((await ok("GET", `/products/${milk}/similar?${pin}`)).map((p: any) => p.name), ["Butter", "Curd"], "same category, in stock, same brand first");
});

test("reviews: only after delivery, one each, and the admin can hide them", async () => {
  const review = { rating: 4, body: "Nice cloth" };
  assert.equal(await code("PUT", `/products/${red}/my-review`, cust, review), "not_bought");
  const o = await placed([{ productId: red, qty: 1 }]);
  await deliver(o.vendorOrders[0].id);
  assert.deepEqual(await ok("GET", `/products/${blue}/my-review`, cust), { allowed: true, review: null });
  await ok("PUT", `/products/${red}/my-review`, cust, { ...review, rating: 2 });
  assert.equal((await call("PUT", `/products/${red}/my-review`, cust, { rating: 6 })).status, 400);
  await ok("PUT", `/products/${blue}/my-review`, cust, review); // another size, so the same review
  const p = await ok("GET", `/products/${blue}`);
  assert.deepEqual([p.ratingAvg, p.ratingCount, p.reviews.map((r: any) => [r.name, r.rating, r.body])], [4, 1, [["P1", 4, "Nice cloth"]]]);
  const { items } = await ok("GET", "/admin/reviews", admin);
  await ok("POST", `/admin/reviews/${items[0].id}/hide`, admin, { hidden: true });
  const hidden = await ok("GET", `/products/${red}`);
  assert.deepEqual([hidden.ratingAvg, hidden.ratingCount, hidden.reviews], [null, 0, []]);
});

const coupon = (more = {}) => ({ code: "save10", title: "10% off", kind: "percent", value: 1000, maxDiscount: 10000, minSubtotal: 50000, startsOn: null, endsOn: null, totalLimit: null, perUserLimit: 1, firstOrderOnly: false, isListed: true, isActive: true, ...more });
test("coupons: limits, and the shop still earns the full price", async () => {
  const { id } = await ok("POST", "/admin/coupons", admin, coupon());
  for (const bad of [{ value: 9500 }, { code: "a b" }, { startsOn: "2027-02-02", endsOn: "2027-02-01" }, { endsOn: "2027-02-31" }]) assert.equal((await call("POST", "/admin/coupons", admin, coupon({ code: "NEW1", ...bad }))).status, 400, JSON.stringify(bad));
  assert.deepEqual((await ok("GET", "/checkout/options")).coupons.map((c: any) => c.code), ["SAVE10"]);
  const quote = (items: Line[], couponCode: string, token = "") => ok("POST", "/cart/quote", token, { pincode: "110001", items, couponCode });
  const q = await quote([{ productId: red, qty: 2 }], "save10");
  assert.deepEqual([q.subtotal, q.discount, q.deliveryFee, q.total, q.coupon.problem], [160000, 10000, 2000, 152000, null], "at most ₹100");
  assert.match((await quote([{ productId: milk, qty: 1 }], "SAVE10")).coupon.problem, /₹440 more/);
  assert.match((await quote([{ productId: red, qty: 1 }], "NOPE")).coupon.problem, /does not work/);

  const o = await placed([{ productId: red, qty: 1 }, { productId: milk, qty: 1 }], { couponCode: "SAVE10" }), vo = o.vendorOrders[0]; // 80000 + 6000
  assert.deepEqual([o.discount, o.total, o.couponCode, vo.discount, vo.total], [8600, 79400, "SAVE10", 8600, 79400]);
  assert.match((await quote([{ productId: red, qty: 1 }], "SAVE10", cust)).coupon.problem, /already used/);
  assert.equal(await code("POST", "/orders", cust, { addressId, items: [{ productId: red, qty: 1 }], paymentMethod: "cod", couponCode: "SAVE10", expectedTotal: 74000, idempotencyKey: `features-key-${++n}` }), "coupon");

  // One item can't be delivered: the discount shrinks with it.
  await ok("POST", `/vendor/orders/${vo.id}/remove-items`, shop, { reason: "Finished", subtotal: 86000, outOfStock: false, items: [{ id: vo.items.find((i: any) => i.productId === milk).id, qty: 1 }] });
  const now = (await ok("GET", `/orders/${o.id}`, cust)).vendorOrders[0];
  assert.deepEqual([now.subtotal, now.discount, now.total], [80000, 8000, 74000]);
  await deliver(vo.id);
  assert.deepEqual(await sums("vendor_ledger", vo.id), { sale: 80000, commission: -8000, cod_cash_held: -74000 }, "the shop keeps its full earning");
  assert.deepEqual(await sums("platform_ledger", vo.id), { commission: 8000, delivery_fee: 2000, coupon: -8000 });
  await ok("POST", `/admin/vendor-orders/${vo.id}/refund`, admin, { reason: "Damaged" });
  assert.equal((await mod.db.one("SELECT amount FROM refunds WHERE vendor_order_id=$1", [vo.id]))!.amount, 74000, "never more than was paid");
  assert.deepEqual(Object.values(await sums("platform_ledger", vo.id)).reduce((a: number, b: any) => a + b, 0), 0);
  assert.equal((await ok("GET", "/admin/coupons", admin))[0].cost, 0);

  // A cancelled order gives the coupon back.
  await ok("PUT", `/admin/coupons/${id}`, admin, coupon({ perUserLimit: 2, totalLimit: 2 }));
  const second = await placed([{ productId: red, qty: 1 }], { couponCode: "SAVE10" });
  assert.equal((await place([{ productId: red, qty: 1 }], { couponCode: "SAVE10" })).body.error.code, "coupon");
  await ok("POST", `/orders/${second.id}/cancel`, cust, {});
  assert.equal((await quote([{ productId: red, qty: 1 }], "SAVE10", cust)).coupon.problem, null);
  await ok("PUT", `/admin/coupons/${id}`, admin, coupon({ perUserLimit: null, firstOrderOnly: true }));
  assert.match((await quote([{ productId: red, qty: 1 }], "SAVE10", cust)).coupon.problem, /first order/);
  assert.equal(await code("DELETE", `/admin/coupons/${id}`, admin), "in_use");
});

test("coupons: the last one is not given twice, and two shops share a discount exactly", async () => {
  await ok("POST", "/admin/coupons", admin, coupon({ code: "LAST", kind: "flat", value: 3333, maxDiscount: null, totalLimit: 1, perUserLimit: null }));
  const theirs = (await ok("POST", "/vendor/products", shop2, shirt({ name: "Jacket", price: 30000 }))).id;
  const both = [{ productId: red, qty: 1 }, { productId: theirs, qty: 1 }];
  const r = await Promise.all([1, 2, 3].map(() => place(both, { couponCode: "LAST" })));
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 409, 409]);
  const o = r.find((x) => x.status === 201)!.body;
  assert.deepEqual([o.discount, o.vendorOrders.reduce((a: number, v: any) => a + v.discount, 0), o.vendorOrders.reduce((a: number, v: any) => a + v.total, 0)], [3333, 3333, o.total]);
  await ok("POST", `/orders/${o.id}/cancel`, cust, {});
});

test("delivery times: only what is open, and never too many", async () => {
  assert.deepEqual((await ok("GET", "/checkout/options")).slots, []);
  const { id } = await ok("POST", "/admin/slots", admin, { startTime: "07:00", endTime: "09:00", maxOrders: 1, isActive: true });
  assert.equal((await call("POST", "/admin/slots", admin, { startTime: "09:00", endTime: "07:00", maxOrders: null, isActive: true })).status, 400);
  const { slots } = await ok("GET", "/checkout/options"), slot = slots.at(-1);
  assert.ok(slots.length >= 2); assert.equal(new Date(slot.endsAt).getTime() - new Date(slot.startsAt).getTime(), 2 * 3600_000);
  assert.equal(new Date(slot.startsAt).toISOString(), new Date(`${slot.date}T07:00:00+05:30`).toISOString(), "Indian time");
  const items = [{ productId: red, qty: 1 }], choice = { id, date: slot.date };
  const r = await Promise.all([place(items, { slot: choice }), place(items, { slot: choice })]);
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 409]);
  const o = r.find((x) => x.status === 201)!.body;
  assert.equal(o.slotStart, slot.startsAt);
  assert.equal((await ok("GET", "/checkout/options")).slots.at(-1).isFull, true);
  for (const date of ["2020-01-01", "2099-01-01"]) assert.equal((await place(items, { slot: { id, date } })).body.error.code, "slot_gone");
  const v = (await ok("GET", "/vendor/orders?tab=new", shop)).items.find((x: any) => x.orderId === o.id);
  assert.equal(v.slotStart ? new Date(v.slotStart).getTime() : null, new Date(slot.startsAt).getTime());
  await ok("POST", `/orders/${o.id}/cancel`, cust, {});
  assert.equal((await ok("GET", "/checkout/options")).slots.at(-1).isFull, false);
});

test("delivery people: their own orders only, the code, and the cash", async () => {
  assert.equal(await code("POST", "/vendor/riders", shop, { phone: "9888888888", name: "Nobody" }), "no_user");
  const [r] = await ok("POST", "/vendor/riders", shop, { phone: "9222222222", name: "Raju" });
  assert.equal((await ok("GET", "/rider", rider)).isRider, true); assert.equal((await ok("GET", "/rider", other)).isRider, false);
  const o = await placed([{ productId: red, qty: 1 }]), vo = o.vendorOrders[0].id;
  assert.equal(await code("POST", `/vendor/orders/${vo}/rider`, shop, { riderId: r.id }), "bad_status", "accept it first");
  await step(vo, "accepted");
  assert.equal(await code("POST", `/vendor/orders/${vo}/rider`, shop2, { riderId: r.id }), "not_found");
  assert.equal(await code("POST", `/rider/orders/${vo}/status`, rider, { status: "out_for_delivery" }), "not_found", "not given to them yet");
  assert.equal((await ok("POST", `/vendor/orders/${vo}/rider`, shop, { riderId: r.id })).rider.name, "Raju");
  await step(vo, "packed");
  assert.equal(await code("POST", `/rider/orders/${vo}/status`, other, { status: "out_for_delivery" }), "not_found");
  const [job] = (await ok("GET", "/rider/orders", rider)).items;
  assert.deepEqual([job.id, job.collectCash, job.address.line1, "deliveryCode" in job], [vo, 82000, "1 St", false]);
  assert.equal((await ok("GET", `/orders/${o.id}`, cust)).vendorOrders[0].rider, undefined);
  await mod.db.run("UPDATE settings SET pickup_check=false"); // the way without it; experience.test.ts has the other
  await ok("POST", `/rider/orders/${vo}/status`, rider, { status: "out_for_delivery" });
  assert.equal((await ok("GET", "/rider/orders", rider)).items[0].needsCode, true);
  const seen = (await ok("GET", `/orders/${o.id}`, cust)).vendorOrders[0];
  assert.deepEqual([seen.rider.name, seen.rider.phone], ["Raju", "9222222222"]);
  assert.equal(await code("POST", "/me/delete", rider, { password: "pass-9222222222" }), "open_orders");
  assert.equal((await call("POST", `/rider/orders/${vo}/status`, rider, { status: "delivered" })).status >= 400, true, "the code is needed");
  await ok("POST", `/rider/orders/${vo}/status`, rider, { status: "delivered", code: seen.deliveryCode });
  assert.equal((await ok("GET", "/rider", rider)).cash, 82000);
  const [past] = (await ok("GET", "/rider/orders?tab=done", rider)).items;
  assert.deepEqual([past.id, past.address], [vo, null]);
  assert.equal((await sums("vendor_ledger", vo)).cod_cash_held, -82000, "the shop's own rider brings the cash to the shop");
  assert.equal(await code("POST", "/me/delete", rider, { password: "pass-9222222222" }), "rider_cash");
  assert.equal(await code("POST", `/vendor/riders/${r.id}/cash`, shop, { amount: 90000 }), "too_much");
  assert.equal((await ok("POST", `/vendor/riders/${r.id}/cash`, shop, { amount: 82000 }))[0].cash, 0);

  // Sukoon Mart's own rider: the cash never reaches the shop.
  await ok("POST", "/admin/riders", admin, { phone: "9222222222", name: "Raju SM" });
  const [ours] = await ok("GET", "/admin/riders", admin);
  assert.deepEqual((await ok("GET", `/admin/riders?vendorId=${shopId}`, admin)).map((x: any) => !!x.ofShop), [false, true]);
  const o2 = await placed([{ productId: red, qty: 1 }]), vo2 = o2.vendorOrders[0].id;
  await step(vo2, "accepted");
  assert.equal(await code("POST", `/vendor/orders/${vo2}/rider`, shop, { riderId: ours.id }), "not_found");
  await ok("POST", `/admin/vendor-orders/${vo2}/rider`, admin, { riderId: ours.id });
  assert.equal(await code("POST", `/vendor/orders/${vo2}/rider`, shop, { riderId: r.id }), "not_yours");
  assert.equal(await code("POST", `/admin/riders/${ours.id}/active`, admin, { isActive: false }), "open_orders");
  await step(vo2, "packed", "out_for_delivery", "delivered");
  assert.equal((await sums("vendor_ledger", vo2)).cod_cash_held, undefined);
  assert.equal((await ok("GET", "/admin/riders", admin))[0].cash, 82000);
  await ok("POST", `/admin/riders/${ours.id}/cash`, admin, { amount: 82000 });
});

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
test("returns: money back or a new one, step by step", async () => {
  const o = await placed([{ productId: red, qty: 2 }, { productId: milk, qty: 1 }]), vo = o.vendorOrders[0];
  await deliver(vo.id);
  const item = (id: number) => vo.items.find((i: any) => i.productId === id).id;
  const ask = (kind: string, items: { id: number; qty: number }[], photo = false) => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ vendorOrderId: String(vo.id), kind, detail: "Too small", items: JSON.stringify(items) })) form.set(k, v);
    if (photo) form.set("image", new Blob([PNG], { type: "image/png" }), "p.png");
    return call("POST", `/orders/${o.id}/return`, cust, form);
  };
  assert.equal((await ask("return", [{ id: item(red), qty: 1 }])).body.error.code, "no_returns", "off until the owner allows it");
  await ok("PUT", "/admin/settings", admin, { ...settings, returnDays: 7, supportWhatsapp: "9999999999" });
  assert.equal((await ok("GET", "/app/config")).supportWhatsapp, "9999999999");
  assert.ok((await ok("GET", `/orders/${o.id}`, cust)).vendorOrders[0].returnUntil);
  assert.deepEqual([(await ok("GET", `/products/${red}`)).returnDays, (await ok("GET", `/products/${milk}`)).returnDays], [7, 0]);
  assert.equal((await ask("return", [{ id: item(milk), qty: 1 }])).body.error.code, "not_returnable", "food");
  assert.equal((await ask("return", [{ id: item(red), qty: 3 }])).body.error.code, "too_many");
  assert.equal((await ask("return", [])).status, 400);
  const asked = await ask("return", [{ id: item(red), qty: 1 }], true);
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  const r = asked.body.vendorOrders[0].returns[0];
  assert.deepEqual([r.status, r.items, r.hasPhoto], ["requested", "1 × Cotton Shirt New", true]);
  assert.equal((await ask("return", [{ id: item(red), qty: 1 }])).body.error.code, "already_open");
  assert.equal((await call("GET", `/vendor/returns/${r.id}/photo`, shop)).status, 200);
  assert.equal((await call("GET", `/vendor/returns/${r.id}/photo`, shop2)).status, 404);
  assert.equal(await code("POST", `/vendor/returns/${r.id}/status`, shop2, { status: "approved" }), "not_found");
  assert.equal(await code("POST", `/admin/returns/${r.id}/refund`, admin), "bad_status", "not collected yet");
  await ok("POST", `/vendor/returns/${r.id}/status`, shop, { status: "approved" });
  await ok("POST", `/vendor/returns/${r.id}/status`, shop, { status: "collected" });
  assert.equal(await code("POST", `/vendor/returns/${r.id}/status`, shop, { status: "done" }), "bad_status", "money is the admin's job");
  assert.equal(await code("POST", "/me/delete", cust, { password: "pass-9111111111" }) !== undefined, true);
  await ok("POST", `/admin/returns/${r.id}/refund`, admin);
  assert.equal(await code("POST", `/admin/returns/${r.id}/refund`, admin), "bad_status", "not twice");
  assert.deepEqual((await mod.db.many("SELECT amount, detail FROM refunds WHERE vendor_order_id=$1", [vo.id])), [{ amount: 80000, detail: "1 × Cotton Shirt New" }]);

  const again = (await ask("replace", [{ id: item(red), qty: 1 }])).body.vendorOrders[0].returns[1], before = await stockOf(red);
  for (const status of ["approved", "collected", "done"]) await ok("POST", `/vendor/returns/${again.id}/status`, shop, { status });
  assert.equal(await stockOf(red), before - 1);
  const third = (await ask("replace", [{ id: item(red), qty: 1 }])).body.vendorOrders[0].returns[2];
  assert.equal((await ok("POST", `/orders/${o.id}/return/${third.id}/withdraw`, cust)).vendorOrders[0].returns[2].status, "withdrawn");
  const fourth = (await ask("return", [{ id: item(red), qty: 1 }])).body.vendorOrders[0].returns[3];
  await ok("POST", `/admin/returns/${fourth.id}/decline`, admin, { reply: "Used" });
  assert.deepEqual((await ok("GET", "/admin/returns", admin)).items.map((x: any) => x.status).sort(), ["declined", "done", "done", "withdrawn"]);
  await mod.db.run("UPDATE vendor_orders SET delivered_at = now() - interval '8 days' WHERE id=$1", [vo.id]);
  assert.equal((await ask("return", [{ id: item(red), qty: 1 }])).body.error.code, "too_late");
});

test("banners, wish list and stock alerts", async () => {
  const banner = { title: "Sale", imageUrl: "/uploads/x.png", linkType: "category", linkValue: String(fashion), pincodes: [], startsOn: null, endsOn: null, sortOrder: 0, isActive: true };
  await ok("POST", "/admin/banners", admin, banner);
  await ok("POST", "/admin/banners", admin, { ...banner, title: "Over", endsOn: "2020-01-01" });
  await ok("POST", "/admin/banners", admin, { ...banner, title: "Elsewhere", pincodes: ["400001"] });
  assert.equal((await call("POST", "/admin/banners", admin, { ...banner, linkValue: "abc" })).status, 400);
  assert.deepEqual((await ok("GET", `/home?${pin}`)).banners.map((b: any) => b.title), ["Sale"]);

  assert.deepEqual((await ok("PUT", `/wishlist/${red}`, cust)).wished, [red]);
  assert.deepEqual((await ok("GET", `/wishlist?${pin}`, cust)).map((p: any) => [p.id, p.here]), [[red, true]]);
  assert.equal((await ok("GET", "/wishlist?pincode=400001", cust))[0].here, false);
  assert.deepEqual((await ok("DELETE", `/wishlist/${red}`, cust)).wished, []);

  assert.equal(await code("PUT", `/stock-alerts/${milk}`, cust), "in_stock");
  const move = (delta: number) => ok("POST", `/vendor/products/${milk}/stock`, shop, { delta });
  await move(-1000);
  assert.deepEqual((await ok("PUT", `/stock-alerts/${milk}`, cust)).waiting, [milk]);
  await move(3); await move(4);
  assert.deepEqual((await mod.db.many("SELECT side, title, body FROM notifications WHERE product_id=$1", [milk])), [{ side: "customer", title: "Back in stock", body: "Fresh Milk, 1 L" }], "told once");
  assert.deepEqual((await ok("GET", "/me/marks", cust)).waiting, []);
});

const send = (file: Buffer | string, check = false) => {
  const form = new FormData();
  form.set("file", new Blob([file as any]), "p.xlsx");
  return call("POST", `/vendor/products/import${check ? "?check=true" : ""}`, shop2, form);
};
test("many products from an Excel or CSV file", async () => {
  const count = async () => (await ok("GET", "/vendor/products", shop2)).length, before = await count();
  const example = readFileSync("public/site/products-example.xlsx");
  const look = await send(example, true);
  assert.deepEqual([look.status, look.body.added, look.body.problems.map((p: any) => [p.row, p.message])], [200, 2, [[4, 'There is no category "Grocery"']]]);
  assert.equal(await count(), before, "only looked");
  assert.equal((await send(example)).body.added, 2);
  const shirts = (await ok("GET", "/vendor/products", shop2)).filter((p: any) => p.name === "Cotton T-shirt");
  assert.deepEqual(shirts.map((p: any) => [p.unit, p.color, p.price, p.stock, p.gstBps, p.hsn]).sort(), [["L", "Red", 44950, 15, 500, "6109"], ["M", "Red", 44950, 20, 500, "6109"]]);
  assert.equal(shirts[0].groupId, shirts[1].groupId);
  assert.ok(shirts.every((p: any) => p.manufacturer === "Acme Clothing, Tiruppur"), "empty cells take the details of the other size");

  const csv = 'Name;Category;Size;Colour;MRP;Price;Stock\n"Cotton T-shirt";fashion;M;red;₹ 599;"399";7\nCap;Fashion;Free;;200;250;1\nCap;Fashion;Free;;200;150;x\n;;;;;;\nCap;Fashion;Free;;200;150;4\nCap;Fashion;Free;;200;150;4\n';
  const r = (await send(csv)).body;
  assert.deepEqual([r.added, r.changed, r.problems.map((p: any) => p.row)], [1, 1, [3, 4, 7]]);
  const m = (await ok("GET", "/vendor/products", shop2)).find((p: any) => p.name === "Cotton T-shirt" && p.unit === "M");
  assert.deepEqual([m.price, m.stock, m.hsn], [39900, 7, "6109"], "columns that are not in the file stay");
  assert.equal((await send("Name,Price\nA,1")).body.error.code, "columns");
  for (const junk of [Buffer.from([0x50, 0x4b, 3, 4, ...Array(60).fill(0)]), example.subarray(0, 3000), Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0])]) assert.equal((await send(junk)).body.error.code, "bad_file");
  // A tiny file that unpacks to 100 MB is refused.
  const bomb = deflateRawSync(Buffer.alloc(100 * 1024 * 1024, 32)), name = Buffer.from("xl/worksheets/sheet1.xml"), local = Buffer.alloc(30), dir = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(name.length, 26);
  dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(bomb.length, 20); dir.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 10); end.writeUInt32LE(30 + name.length + bomb.length, 16);
  assert.equal((await send(Buffer.concat([local, name, bomb, dir, name, end]))).body.error.code, "bad_file");
});

test("deleting an account also removes reviews, wishes and return photos", async () => {
  await ok("PUT", `/wishlist/${red}`, cust);
  await mod.db.run("UPDATE reviews SET is_hidden=false"); await mod.db.run("UPDATE refunds SET status='processed'");
  for (const { id, status } of await mod.db.many("SELECT id, status FROM vendor_orders WHERE status NOT IN ('delivered','cancelled','refunded')")) await ok("POST", `/admin/vendor-orders/${id}/cancel`, admin, { reason: `was ${status}` });
  await ok("POST", "/me/delete", cust, { password: "pass-9111111111" });
  for (const t of ["reviews", "wishlist", "returns"]) assert.equal((await mod.db.one(`SELECT count(*) AS n FROM ${t}`))!.n, 0, t);
  assert.equal((await mod.db.one("SELECT count(*) AS n FROM files WHERE NOT is_public"))!.n, 0);
  assert.equal((await ok("GET", `/products/${red}`)).ratingCount, 0);
});

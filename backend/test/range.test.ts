import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import pg from "pg";
import { isGstin } from "../src/lib/gst.js";

const base = process.env.TEST_DATABASE_SERVER ?? "postgres://sukoon:sukoon@127.0.0.1:5544";
Object.assign(process.env, {
  NODE_ENV: "test", DATABASE_URL: `${base}/sukoon_test_range`, UPLOAD_DIR: "./uploads/test", ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "test-password",
  OWNER_PHONE: "9000000001", OWNER_EMAIL: "u9000000001@example.com", MAIL_FROM: "", SMTP_HOST: "", BREVO_API_KEY: "",
});
const fake = (state: string, pan: string) => [..."0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((c) => `${state}${pan}1Z${c}`).find(isGstin)!;
/** One degree of latitude is about 111.2 km, so this is `km` north of the shop. */
const SHOP = { lat: 26.12, lng: 85.39 }, north = (km: number) => ({ lat: SHOP.lat + km / 111.19, lng: SHOP.lng });

let server: Server, root: string, mod: typeof import("../src/db.js"), range: typeof import("../src/services/range.js");
let admin = "", owner = "", shop = "", cust = "", ownId = 0, shopId = 0, rice = 0, tea = 0;
async function call(method: string, p: string, token = "", body?: unknown) {
  const r = await fetch(`${root}/api/v1${p}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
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
const seen = async (pincode: string, at?: { lat: number; lng: number }) =>
  (await ok("GET", `/products?pincode=${pincode}${at ? `&lat=${at.lat}&lng=${at.lng}` : ""}`)).items.map((p: any) => p.name).sort().join();
const me = async () => (await ok("GET", "/vendor/me", shop)).vendor;
const ledger = () => mod.db.many("SELECT type, amount, note, gst_bps, range_from::text AS day FROM vendor_ledger WHERE vendor_id=$1 ORDER BY id", [shopId]);
const settings = { commissionBps: 1000, upiId: "", upiName: "S", codEnabled: true, upiEnabled: false, codCollector: "vendor", paymentWindowMinutes: 30, supportPhone: "" };
const shopForm = { storeName: "Kirana", ownerName: "Ravi", address: "Motijheel", pincode: "842001", gstEnrolment: "10ENROLMENT0001" };

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  await c.query("DROP DATABASE IF EXISTS sukoon_test_range WITH (FORCE)");
  await c.query("CREATE DATABASE sukoon_test_range");
  await c.end();
  mod = await import("../src/db.js"); range = await import("../src/services/range.js");
  await (await import("../src/migrations.js")).runMigrations();
  await mod.db.run("UPDATE settings SET own_radius_km=NULL"); // no limit for the own store, so that it is not in the way here
  server = (await import("../src/app.js")).createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  admin = (await ok("POST", "/admin/login", "", { username: "admin", password: "test-password" })).token;
  const { email, password } = person("9000000001");
  owner = (await ok("POST", "/auth/password", "", { email, password, code: (await ok("POST", "/auth/password/code", "", { email })).devCode })).token;
  shop = await join("9000000002"); cust = await join("9111111111");
  const area = { city: "Muzaffarpur", deliveryFee: 2500, freeAbove: null, minOrder: 0, etaMinutes: 30 };
  for (const [name, pincode, at] of [["City", "842001", north(2)], ["Near", "842004", north(8)], ["Far", "843109", north(18)], ["No location", "843111", {}], ["Noida", "201301", { lat: 28.57, lng: 77.32 }]] as const)
    await ok("POST", "/admin/areas", admin, { ...area, name, pincode, ...at });
  const cat = (await ok("POST", "/admin/categories", admin, { name: "All" })).id;
  ownId = (await ok("GET", "/vendor/me", owner)).vendor.id;
  await ok("PUT", `/admin/vendors/${ownId}`, admin, { storeName: "Own", address: "x", pincode: "842001", commissionBps: 0 });
  const p = { categoryId: cat, unit: "1 kg", mrp: 10000, price: 10000, stock: 50 };
  rice = (await ok("POST", "/vendor/products", owner, { ...p, name: "Rice" })).id;
  shopId = (await ok("POST", "/vendor/register", shop, shopForm)).vendor.id;
  await ok("POST", `/admin/vendors/${shopId}/status`, admin, { status: "approved" });
  tea = (await ok("POST", "/vendor/products", shop, { ...p, name: "Tea" })).id;
  await ok("PUT", "/admin/settings", admin, settings);
});
after(async () => { server.close(); await mod.pool.end(); });

test("your own store without a limit delivers to every area; another state needs a regular GSTIN", async () => {
  for (const pin of ["842001", "842004", "843109", "843111"]) assert.match(await seen(pin), /Rice/, pin);
  assert.equal(await seen("201301"), "");
  const row = (await ok("GET", "/admin/vendors", admin)).items.find((v: any) => v.id === ownId);
  assert.equal(row.otherStateAreas, 1);
  assert.ok(row.areaCount > 30 && row.areas.length === 30, "saved areas and those that opened by themselves");
  const edit = { storeName: "Own", address: "x", pincode: "842001", commissionBps: 0 };
  await ok("PUT", `/admin/vendors/${ownId}`, admin, { ...edit, gstin: fake("10", "AAAAA0000A") });
  assert.equal(await seen("201301"), "Rice");
  await ok("PUT", `/admin/vendors/${ownId}`, admin, { ...edit, gstin: "" });
});

test("other shops stay within the limit around their location", async () => {
  assert.equal(await seen("842001"), "Rice,Tea", "before the shop has a location, the middle of its pincode counts");
  assert.equal(await seen("843109"), "Rice");
  assert.equal(await code("POST", "/vendor/me/range", shop, { km: 20 }), "no_location");
  await ok("PUT", "/vendor/me", shop, { ...shopForm, ...SHOP });
  assert.equal(await seen("842004"), "Rice,Tea", "8 km");
  assert.equal(await seen("843109"), "Rice", "18 km");
  assert.equal(await seen("843111"), "Rice", "27 km, from the middle of the pincode");
  assert.equal(await seen("201301"), "");

  await ok("POST", "/vendor/me/distance", shop, { km: 5 });
  assert.equal(await seen("842004"), "Rice", "the shop chose 5 km");
  assert.deepEqual((await me()).areas.map((a: any) => a.name), ["City", "MIT", "MIC"]);
  assert.equal(await code("POST", "/vendor/me/distance", shop, { km: 11 }), "too_far");
  await ok("POST", "/vendor/me/distance", shop, { km: 10 });
  await ok("PUT", "/admin/settings", admin, { ...settings, maxRadiusKm: 7 });
  assert.equal(await seen("842004"), "Rice", "a lower limit applies at once");
  await ok("PUT", "/admin/settings", admin, { ...settings, maxRadiusKm: 10 });
  assert.equal((await ok("GET", "/admin/areas", admin)).find((a: any) => a.name === "Near").vendors, 2);
});

test("the customer's exact place decides, in the lists, the cart and the order", async () => {
  assert.equal(await seen("843109", north(9)), "Rice,Tea", "the near edge of a far pincode");
  assert.equal(await seen("842004", north(11)), "Rice", "the far edge of a near pincode");
  assert.equal(await seen("842001", north(11)), "Rice", "even in the shop's own pincode");
  assert.equal(await seen("842004", { lat: 28.6, lng: 77.2 }), "Rice,Tea", "a location from another city is ignored");
  const home = await ok("GET", `/home?pincode=842004&lat=${north(11).lat}&lng=${SHOP.lng}`);
  assert.deepEqual(home.sections[0].products.map((p: any) => p.name), ["Rice"]);

  const address = async (at: object) => (await ok("POST", "/addresses", cust, { label: "Home", recipient: "A", phone: "9111111111", line1: "1", city: "M", pincode: "842004", ...at })).id;
  const items = [{ productId: tea, qty: 1 }, { productId: rice, qty: 1 }], far = north(11);
  assert.equal((await ok("POST", "/cart/quote", "", { pincode: "842004", ...far, items })).items[0].problem, "No longer available here");
  const q = await ok("POST", "/cart/quote", "", { pincode: "842004", items });
  assert.ok(q.canCheckout);
  const place = (addressId: number, key: string) => call("POST", "/orders", cust, { addressId, items, paymentMethod: "cod", expectedTotal: q.total, idempotencyKey: key });
  assert.equal((await place(await address(far), "range-key-1")).body.error.code, "cart_changed", "an older app cannot order past the limit");
  assert.equal((await place(await address(north(9)), "range-key-2")).status, 201);
});

test("a longer distance: apply, offer, agree, monthly charge, stop", async () => {
  assert.equal(await code("POST", "/vendor/me/range", shop, { km: 10 }), "within_limit");
  assert.equal(await code("POST", "/vendor/me/range", owner, { km: 20 }), "no_limit");
  await ok("POST", "/vendor/me/range", shop, { km: 20, reason: "Many customers" });
  assert.equal(await code("POST", "/vendor/me/range", shop, { km: 25 }), "already_applied");
  assert.equal((await ok("GET", "/admin/dashboard", admin)).rangesPending, 1);
  const { id } = (await ok("GET", "/admin/ranges?status=pending", admin)).items[0];
  assert.equal(await code("POST", `/vendor/me/range/${id}/accept`, shop, { km: 20, monthlyFee: 0 }), "changed", "a shop cannot approve itself");
  assert.equal((await call("POST", `/admin/ranges/${id}/approve`, shop, { km: 20, monthlyFee: 0 })).status, 401);

  await ok("POST", `/admin/ranges/${id}/approve`, admin, { km: 20, monthlyFee: 50000 });
  assert.equal(await seen("843109"), "Rice", "nothing changes until the shop agrees");
  assert.deepEqual(await ledger(), []);
  assert.equal((await me()).range.request.monthlyFee, 50000);
  assert.equal(await code("POST", `/vendor/me/range/${id}/accept`, shop, { km: 20, monthlyFee: 10000 }), "changed");
  assert.equal((await call("POST", `/vendor/me/range/${id}/accept`, owner, { km: 20, monthlyFee: 50000 })).status, 404);
  await Promise.all([1, 2, 3].map(() => ok("POST", `/vendor/me/range/${id}/accept`, shop, { km: 20, monthlyFee: 50000 })));
  assert.equal(await seen("843109"), "Rice,Tea");
  assert.deepEqual((await ledger()).map((l) => [l.type, l.amount]), [["range_fee", -50000]], "charged once, without GST when you have no GSTIN");
  const v = await me();
  assert.deepEqual([v.limitKm, v.reachKm, v.range.active.km, v.range.request], [20, 20, 20, null]);
  assert.equal((await ok("GET", "/admin/dashboard", admin)).rangeFees, 50000);

  // Two months and a day later, with a server that slept in between.
  await mod.db.run("UPDATE range_requests SET started_on = started_on - interval '2 months' - interval '1 day'");
  await mod.db.run("UPDATE vendor_ledger SET range_from = (SELECT started_on FROM range_requests)");
  await Promise.all([range.chargeRanges(), range.chargeRanges()]);
  await range.chargeRanges();
  assert.equal((await ledger()).length, 3);
  const next = (await me()).range.active.nextChargeOn, today = (await mod.db.one("SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date::text AS d"))!.d;
  assert.ok(next > today, next);

  await ok("POST", `/vendor/me/range/${id}/stop`, shop);
  await ok("POST", `/vendor/me/range/${id}/stop`, shop);
  assert.equal(await seen("843109"), "Rice");
  assert.equal(await seen("842004"), "Rice,Tea", "back to the normal limit");
  await mod.db.run("UPDATE range_requests SET started_on = started_on - interval '3 months'");
  await range.chargeRanges();
  assert.equal((await ledger()).length, 3, "no charge after stopping");
});

test("a month that starts on the 31st is charged once every month", async () => {
  await mod.db.run("INSERT INTO range_requests (vendor_id, km, status, monthly_fee, started_on) VALUES ($1, 30, 'active', 100, '2026-01-31')", [shopId]);
  await range.chargeRanges();
  assert.deepEqual((await ledger()).slice(3, 7).map((l) => l.day), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
  await ok("POST", `/admin/vendors/${shopId}/status`, admin, { status: "suspended", note: "x" });
  assert.equal((await mod.db.one("SELECT count(*) n FROM range_requests WHERE status='active'"))!.n, 0, "suspending stops the charge");
  await ok("POST", `/admin/vendors/${shopId}/status`, admin, { status: "approved" });
});

test("reject, free approval, and GST with a monthly bill", async () => {
  const apply = async (km: number) => { await ok("POST", "/vendor/me/range", shop, { km }); return (await ok("GET", "/admin/ranges?status=pending", admin)).items[0].id; };
  await ok("POST", `/admin/ranges/${await apply(40)}/reject`, admin, { note: "Too far for now" });
  assert.deepEqual([(await me()).range.request.status, (await me()).range.request.note], ["rejected", "Too far for now"]);
  const n = (await ledger()).length;
  await ok("POST", `/admin/ranges/${await apply(15)}/approve`, admin, { km: 15, monthlyFee: 0 });
  assert.equal((await me()).reachKm, 15, "a free one starts at once");
  assert.equal((await ledger()).length, n);

  await ok("PUT", "/admin/settings", admin, { ...settings, businessName: "Sukoon Mart", businessAddress: "Main Road, 842001", businessGstin: fake("10", "CCCCC2222C"), deliveryGstBps: 1800 });
  const id = await apply(20);
  await ok("POST", `/admin/ranges/${id}/approve`, admin, { km: 20, monthlyFee: 50000 });
  assert.equal((await me()).range.request.monthlyGst, 9000);
  await ok("POST", `/vendor/me/range/${id}/accept`, shop, { km: 20, monthlyFee: 50000 });
  assert.deepEqual((await ledger()).slice(n).map((l) => [l.type, l.amount, l.gstBps]), [["range_fee", -50000, 1800], ["range_fee_gst", -9000, 1800]]);
  const { billCommission } = await import("../src/services/invoices.js");
  assert.equal(await billCommission(), 0, "the month is not over");
  await mod.db.run("UPDATE vendor_ledger SET created_at = created_at - interval '1 month' WHERE gst_bps IS NOT NULL");
  assert.equal(await billCommission(), 1);
  assert.equal(await billCommission(), 0);
  const bill = (await mod.db.one("SELECT data FROM invoices WHERE vendor_id=$1", [shopId]))!.data;
  assert.deepEqual([bill.total, bill.lines[0].taxable, bill.lines[0].cgst, bill.lines[0].sgst], [59000, 50000, 4500, 4500]);
  assert.match(bill.lines[0].name, /Long-distance delivery \(20 km/);
});

test("a pincode opens by itself when a shop is near enough", async () => {
  const check = async (pin: string, at?: { lat: number; lng: number }) => (await ok("GET", `/areas/check?pincode=${pin}${at ? `&lat=${at.lat}&lng=${at.lng}` : ""}`));
  assert.deepEqual((await check("843108")).place && Object.keys((await check("843108")).place), ["lat", "lng"], "the map can open there");
  assert.equal((await check("999999")).place, null);
  const auto = { areas: true, deliveryFee: 3000, freeAbove: 50000, minOrder: 0, etaMinutes: 40, ownRadiusKm: 50 };
  await ok("PUT", "/admin/settings", admin, { ...settings, auto });
  const { active } = (await me()).range;
  await ok("POST", `/vendor/me/range/${active.id}/stop`, shop);
  // Nobody added 843108 (P Kolhua, about 8 km away), 843312 (Aurai, about 29 km) or 800001 (Patna, about 62 km).
  assert.deepEqual([(await check("843108")).serviceable, await seen("843108"), await seen("843312"), await seen("800001")], [true, "Rice,Tea", "Rice", ""]);
  assert.equal((await check("800001")).serviceable, false);
  assert.equal((await check("110001")).serviceable, false, "another state");
  assert.equal((await check("999999")).serviceable, false, "no such pincode");
  const list = await ok("GET", "/areas");
  assert.ok(list.some((a: any) => a.pincode === "843108") && list.length <= 30 && !list.some((a: any) => a.pincode === "201301"));
  assert.equal(new Set(list.map((a: any) => a.id)).size, list.length);

  const items = [{ productId: tea, qty: 1 }], q = await ok("POST", "/cart/quote", "", { pincode: "843108", items });
  assert.deepEqual([q.deliveryFee, q.freeAbove, q.etaMinutes, q.canCheckout], [3000, 50000, 40, true]);
  const address = await ok("POST", "/addresses", cust, { label: "Home", recipient: "A", phone: "9111111111", line1: "1", city: "M", pincode: "843108" });
  assert.equal(address.serviceable, true);
  const o = await ok("POST", "/orders", cust, { addressId: address.id, items, paymentMethod: "cod", expectedTotal: q.total, idempotencyKey: "range-key-auto" });
  for (const status of ["accepted", "packed", "out_for_delivery"]) await ok("POST", `/vendor/orders/${o.vendorOrders[0].id}/status`, shop, { status });
  assert.equal((await mod.db.one("SELECT data->'buyer'->>'state' AS s FROM invoices WHERE vendor_order_id=$1 AND seller='shop'", [o.vendorOrders[0].id]))!.s, "10");
  assert.equal(await code("POST", "/cart/quote", "", { pincode: "800001", items }), "not_serviceable");

  await ok("PUT", "/admin/settings", admin, { ...settings, auto: { ...auto, ownRadiusKm: null } });
  assert.equal(await seen("800001"), "Rice", "no limit for your own store");
  const area = { name: "Kolhua", city: "Muzaffarpur", pincode: "843108", deliveryFee: 1000, freeAbove: null, minOrder: 0, etaMinutes: 20 };
  const { id } = await ok("POST", "/admin/areas", admin, area);
  assert.equal((await ok("POST", "/cart/quote", "", { pincode: "843108", items })).deliveryFee, 1000, "a saved area has its own prices");
  await ok("PUT", `/admin/areas/${id}`, admin, { ...area, isActive: false });
  assert.equal((await check("843108")).serviceable, false, "switched off by hand");
  await ok("DELETE", `/admin/areas/${id}`, admin);
  await ok("PUT", "/admin/settings", admin, { ...settings, auto: { ...auto, areas: false } });
  assert.equal((await check("843108")).serviceable, false);
  assert.equal(await seen("842004"), "Rice,Tea", "saved areas go on");
  await ok("PUT", "/admin/settings", admin, settings);
  assert.equal((await mod.db.one("SELECT auto_areas FROM settings"))!.autoAreas, false, "an older panel does not change it");
});

test("your own store goes by distance like the others, also in areas added by hand", async () => {
  const auto = { areas: true, deliveryFee: 3000, freeAbove: null, minOrder: 0, etaMinutes: 40 };
  await ok("PUT", `/admin/vendors/${ownId}`, admin, { storeName: "Own", address: "x", pincode: "842001", commissionBps: 0, ...SHOP });
  await ok("PUT", "/admin/settings", admin, { ...settings, auto: { ...auto, ownRadiusKm: 10 } });
  assert.match(await seen("842004"), /Rice/, "8 km");
  assert.equal(await seen("843109"), "", "18 km, a saved area");
  assert.equal(await seen("842001", north(11)), "", "too far, even in its own pincode");
  await ok("PUT", "/admin/settings", admin, { ...settings, auto: { ...auto, ownRadiusKm: 20 } });
  assert.match(await seen("843109"), /Rice/, "the distance from the settings counts");
});

test("the same thing in several shops is shown once, from the nearest shop that can sell it", async () => {
  await ok("PUT", "/vendor/me", shop, { ...shopForm, ...north(6) }); // the own store is at 0 km, this one 6 km north
  const cat = (await ok("GET", "/categories"))[0].id, p = { categoryId: cat, name: "Soap", unit: "100 g", mrp: 5000, stock: 5 };
  const mine = (await ok("POST", "/vendor/products", owner, { ...p, price: 4500 })).id, theirs = (await ok("POST", "/vendor/products", shop, { ...p, name: "SOAP", price: 3000 })).id;
  const big = (await ok("POST", "/vendor/products", shop, { ...p, unit: "500 g", mrp: 20000, price: 15000 })).id;
  const soaps = async (km: number, more = "") => (await ok("GET", `/products?pincode=842001&lat=${north(km).lat}&lng=${SHOP.lng}&q=soap${more}`)).items.map((x: any) => x.id).sort();
  const deals = async (km: number) => (await ok("GET", `/home?pincode=842001&lat=${north(km).lat}&lng=${SHOP.lng}`)).deals.map((x: any) => x.id).sort();
  assert.deepEqual(await soaps(1), [mine, big].sort(), "next to the own store; another size is another thing");
  assert.deepEqual(await soaps(5), [theirs, big].sort(), "next to the other shop");
  assert.deepEqual([await deals(1), await deals(5)], [[mine, big].sort(), [theirs, big].sort()]);
  assert.deepEqual(await soaps(1, `&vendorId=${shopId}`), [theirs, big].sort(), "a shop's own page shows all it has");
  assert.deepEqual((await ok("GET", `/products/${mine}/similar?pincode=842001`)).map((x: any) => x.id).includes(theirs), false, "the same soap is not similar to itself");
  await ok("POST", `/vendor/products/${mine}/stock`, owner, { delta: -5 });
  assert.deepEqual(await soaps(1), [theirs, big].sort(), "sold out nearby, so the next shop");
});

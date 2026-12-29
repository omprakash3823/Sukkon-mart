import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import pg from "pg";
import { financialYear, isGstin, isTcsGstin, splitTax, stateFromPincode } from "../src/lib/gst.js";

const base = process.env.TEST_DATABASE_SERVER ?? "postgres://sukoon:sukoon@127.0.0.1:5544";
Object.assign(process.env, {
  NODE_ENV: "test", DATABASE_URL: `${base}/sukoon_test_gst`, UPLOAD_DIR: "./uploads/test", ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "test-password",
  OWNER_PHONE: "9000000001", OWNER_EMAIL: "u9000000001@example.com", MAIL_FROM: "", SMTP_HOST: "", BREVO_API_KEY: "",
});
/** Made-up numbers with a correct check digit. */
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const fake = (state: string, pan = "AAAAA0000A") => [...DIGITS].map((c) => `${state}${pan}1Z${c}`).find(isGstin)!;
const DELHI = fake("07"), OTHER = fake("07", "BBBBB1111B"), PLATFORM = fake("07", "CCCCC2222C");

let server: Server, root: string, mod: typeof import("../src/db.js");
let admin = "", owner = "", cust = "", shop = "", ownId = 0, shopId = 0, cat = 0, delhi = 0, noida = 0, home = 0, away = 0, milk = 0, soap = 0, chips = 0;
async function call(method: string, p: string, token = "", body?: unknown) {
  const r = await fetch(`${root}/api/v1${p}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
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
let key = 0;
async function order(items: [number, number][], addressId = home, pincode = "110001") {
  const lines = items.map(([productId, qty]) => ({ productId, qty }));
  const q = await ok("POST", "/cart/quote", "", { pincode, items: lines });
  return ok("POST", "/orders", cust, { addressId, items: lines, paymentMethod: "cod", expectedTotal: q.total, idempotencyKey: `gst-key-${++key}` });
}
const move = async (vo: number, ...steps: string[]) => { for (const status of steps) await ok("POST", `/admin/vendor-orders/${vo}/status`, admin, { status }); };
const dispatch = (vo: number) => move(vo, "accepted", "packed", "out_for_delivery");
const bills = (vo: number) => mod.db.many("SELECT * FROM invoices WHERE vendor_order_id=$1 ORDER BY id", [vo]);
async function pdfText(link: string, layout = true) {
  const r = await fetch(root + link);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "application/pdf");
  const file = path.join(mkdtempSync(path.join(tmpdir(), "bill-")), "b.pdf");
  writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  if (process.env.KEEP_PDF) writeFileSync(path.join(process.env.KEEP_PDF, `bill-${++key}.pdf`), await import("node:fs").then((m) => m.readFileSync(file)));
  try { return execFileSync("pdftotext", [...(layout ? ["-layout"] : []), file, "-"]).toString(); } catch { return null; } // pdftotext may not be installed
}
const settings = { commissionBps: 1000, upiId: "", upiName: "S", codEnabled: true, upiEnabled: false, codCollector: "vendor", paymentWindowMinutes: 30, supportPhone: "" };
const own = () => ({ storeName: "Sukoon Store", address: "1 Main Road, Delhi", pincode: "110001", commissionBps: 0, areaIds: [delhi, noida] });

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  await c.query("DROP DATABASE IF EXISTS sukoon_test_gst WITH (FORCE)");
  await c.query("CREATE DATABASE sukoon_test_gst");
  await c.end();
  mod = await import("../src/db.js");
  await (await import("../src/migrations.js")).runMigrations();
  server = (await import("../src/app.js")).createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  admin = (await ok("POST", "/admin/login", "", { username: "admin", password: "test-password" })).token;
  const { email, password } = person("9000000001");
  owner = (await ok("POST", "/auth/password", "", { email, password, code: (await ok("POST", "/auth/password/code", "", { email })).devCode })).token;
  cust = await join("9111111111"); shop = await join("9000000002");
  const area = { city: "X", deliveryFee: 2500, freeAbove: null, minOrder: 0, etaMinutes: 15 };
  delhi = (await ok("POST", "/admin/areas", admin, { ...area, name: "CP", pincode: "110001" })).id;
  noida = (await ok("POST", "/admin/areas", admin, { ...area, name: "Noida", pincode: "201301" })).id;
  cat = (await ok("POST", "/admin/categories", admin, { name: "All" })).id;
  ownId = (await ok("GET", "/vendor/me", owner)).vendor.id;
  const a = { label: "Home", recipient: "Asha", phone: "9111111111", line1: "5 Park Street", city: "City" };
  home = (await ok("POST", "/addresses", cust, { ...a, pincode: "110001" })).id;
  away = (await ok("POST", "/addresses", cust, { ...a, pincode: "201301" })).id;
});
after(async () => { server.close(); await mod.pool.end(); });

test("GSTIN: state, pattern and check digit", () => {
  assert.ok(isGstin("27AAPFU0939F1ZV")); // widely published sample
  assert.ok(isGstin(DELHI));
  for (const bad of ["", "HELLO", "27AAPFU0939F1ZA", "72AAPFU0939F1ZV", "27AAPFU0939F1Z", "27AAPFU0993F1ZV", "27aapfu0939f1zv"]) assert.ok(!isGstin(bad), bad);
});

test("tax split always adds up, financial year turns on 1 April IST", () => {
  for (const bps of [0, 25, 300, 500, 1800, 4000]) for (let total = 1; total < 3000; total += 7) for (const inter of [true, false]) {
    const s = splitTax(total, bps, inter);
    assert.equal(s.taxable + s.cgst + s.sgst + s.igst, total);
    assert.equal(s.cgst, s.sgst);
    assert.ok(Math.abs(s.cgst + s.sgst + s.igst - (total * bps) / (10_000 + bps)) <= 1);
  }
  assert.deepEqual(splitTax(11800, 1800, false), { taxable: 10000, cgst: 900, sgst: 900, igst: 0 });
  assert.equal(financialYear(new Date("2027-03-31T18:29:00Z")), "2627");
  assert.equal(financialYear(new Date("2027-03-31T18:30:00Z")), "2728");
  assert.deepEqual(["110001", "201301", "400001", "403001", "194101", "247001"].map(stateFromPincode), ["07", "09", "27", "30", "38", null]);
});

test("shops: GST numbers are checked, required for approval, then locked", async () => {
  const form = { storeName: "Kirana", ownerName: "Ravi", address: "2 Market, Delhi", pincode: "110001" };
  assert.match((await call("POST", "/vendor/register", shop, { ...form, gstin: "HELLO" })).body.error.message, /not valid/);
  assert.equal((await call("POST", "/vendor/register", shop, { ...form, fssai: "12" })).body.error.code, "fssai");
  shopId = (await ok("POST", "/vendor/register", shop, form)).vendor.id;
  const approve = () => call("POST", `/admin/vendors/${shopId}/status`, admin, { status: "approved" });
  assert.equal((await approve()).body.error.code, "gst_missing");
  await ok("PUT", "/vendor/me", shop, { ...form, gstEnrolment: "07ENROLMENT0001" });
  assert.equal((await approve()).status, 200);
  assert.equal((await call("PUT", "/vendor/me", shop, { ...form, gstin: OTHER })).body.error.code, "gst_locked");
  await ok("PUT", "/vendor/me", shop, { ...form, address: "3 Market, Delhi" }); // an older app does not send the enrolment number
  assert.equal((await ok("GET", "/vendor/me", shop)).vendor.gstEnrolment, "07ENROLMENT0001");
  const edit = { ...form, commissionBps: null, areaIds: [delhi, noida] };
  assert.equal((await call("PUT", `/admin/vendors/${shopId}`, admin, edit)).body.error.code, "other_state");
  await ok("PUT", `/admin/vendors/${shopId}`, admin, { ...edit, areaIds: [delhi] });
  chips = (await ok("POST", "/vendor/products", shop, { categoryId: cat, name: "आलू Chips", unit: "90 g", mrp: 2000, price: 2000, stock: 50 })).id;
  assert.equal((await call("POST", "/admin/areas", admin, { name: "S", city: "S", pincode: "247001", deliveryFee: 0, freeAbove: null, minOrder: 0, etaMinutes: 9 })).status, 400, "pincode shared by two states");
});

test("products of a GST shop need an HSN code and an allowed rate", async () => {
  const p = { categoryId: cat, name: "Fresh Milk", unit: "1 L", mrp: 6000, price: 6000, stock: 50 };
  milk = (await ok("POST", "/vendor/products", owner, p)).id; // no GSTIN yet
  await ok("PUT", `/admin/vendors/${ownId}`, admin, { ...own(), gstin: DELHI });
  assert.equal((await call("PUT", `/vendor/products/${milk}`, owner, p)).body.error.code, "gst_details");
  assert.equal((await call("PUT", `/vendor/products/${milk}`, owner, { ...p, hsn: "0401", gstBps: 700 })).body.error.code, "gst_rate");
  assert.equal((await call("PUT", `/vendor/products/${milk}`, owner, { ...p, hsn: "04012", gstBps: 0 })).status, 400);
  soap = (await ok("POST", "/vendor/products", owner, { ...p, name: "Soap", unit: "100 g", price: 5900, hsn: "3401", gstBps: 1800 })).id;
  assert.equal((await ok("PUT", `/vendor/products/${soap}`, owner, { ...p, name: "Soap", unit: "100 g", price: 5900 })).gstBps, 1800, "an older app keeps the saved rate");
});

test("a bill waits for missing details without stopping the delivery, then is frozen", async () => {
  const o = await order([[milk, 1], [soap, 2]]), vo = o.vendorOrders[0].id;
  assert.equal((await call("POST", `/orders/${o.id}/invoice`, cust)).body.error.code, "no_bill");
  await dispatch(vo);
  assert.deepEqual((await bills(vo)).map((b) => b.seller), ["platform"], "goods bill waits: milk has no HSN");
  assert.match((await call("POST", `/admin/orders/${o.id}/invoice`, admin)).body.error.message, /Fresh Milk/);
  assert.match((await call("POST", `/vendor/orders/${vo}/invoice`, owner)).body.error.message, /Fresh Milk/);
  await ok("PUT", `/vendor/products/${milk}`, owner, { categoryId: cat, name: "Fresh Milk", unit: "1 L", mrp: 6000, price: 6000, stock: 50, hsn: "0401", gstBps: 0 });
  const { path: link } = await ok("POST", `/orders/${o.id}/invoice`, cust);
  const b = (await bills(vo)).find((x) => x.seller === "shop")!;
  assert.match(b.number, new RegExp(`^S${ownId}-\\d{4}-1$`));
  assert.equal(b.data.title, "Invoice-cum-Bill of Supply");
  assert.deepEqual(b.data.lines.map((l: any) => [l.taxable, l.cgst, l.sgst, l.igst, l.total]), [[6000, 0, 0, 0, 6000], [10000, 900, 900, 0, 11800]]);
  const text = await pdfText(link);
  if (text) for (const s of [DELHI, "CGST", "SGST", "3401", "₹178.00", "Delivery charge", o.code]) assert.ok(text.includes(s), s);
  await ok("PUT", `/vendor/products/${soap}`, owner, { categoryId: cat, name: "New name", unit: "x", mrp: 9900, price: 9900, stock: 50, hsn: "3401", gstBps: 500 });
  await ok("POST", `/orders/${o.id}/invoice`, cust);
  assert.deepEqual((await bills(vo)).find((x) => x.seller === "shop"), b, "never changes, never doubles");
  await ok("PUT", `/vendor/products/${soap}`, owner, { categoryId: cat, name: "Soap", unit: "100 g", mrp: 6000, price: 5900, stock: 50, hsn: "3401", gstBps: 1800 });
});

test("another state means IGST; the platform bills delivery with its own GSTIN; refunds make credit notes", async () => {
  assert.equal((await call("PUT", "/admin/settings", admin, { ...settings, businessGstin: PLATFORM })).status, 400, "name, address and rate are needed too");
  await ok("PUT", "/admin/settings", admin, { ...settings, businessName: "Sukoon Mart Pvt Ltd", businessAddress: "9 Office Road, Delhi 110001", businessGstin: PLATFORM, deliveryGstBps: 500 });
  await ok("PUT", "/admin/settings", admin, settings); // a request without the new fields keeps them
  const kept = await ok("GET", "/admin/settings", admin);
  assert.deepEqual([kept.businessName, kept.businessGstin, kept.deliveryGstBps, kept.gstRates], ["Sukoon Mart Pvt Ltd", PLATFORM, 500, [0, 500, 1800, 4000]]);
  const o = await order([[soap, 1]], away, "201301"), vo = o.vendorOrders[0].id;
  await dispatch(vo); await move(vo, "delivered");
  const [goods, delivery] = await bills(vo);
  assert.equal(goods!.data.tax, "igst");
  assert.deepEqual([goods!.data.lines[0].taxable, goods!.data.lines[0].igst], [5000, 900]);
  assert.equal(delivery!.data.seller.gstin, PLATFORM);
  assert.deepEqual([delivery!.data.lines[0].taxable, delivery!.data.lines[0].igst], [2381, 119]);
  await ok("POST", `/admin/vendor-orders/${vo}/refund`, admin, { reason: "Damaged" });
  const notes = (await bills(vo)).filter((b) => b.kind === "credit_note");
  assert.equal(notes.length, 2);
  assert.ok(notes[0]!.data.against.startsWith(goods!.number));
  assert.equal(notes[0]!.data.total, 5900);
  const mine = await pdfText((await ok("POST", `/vendor/orders/${vo}/invoice`, owner)).path);
  if (mine) { assert.ok(mine.includes("Credit Note") && mine.includes("IGST")); assert.ok(!mine.includes("Delivery charge"), "a shop does not see the platform's bill"); }
});

test("an unregistered shop never charges GST; Hindi names print; cancelled before dispatch means no bill", async () => {
  const o = await order([[chips, 2]]), vo = o.vendorOrders[0].id;
  await dispatch(vo);
  const [b] = await bills(vo);
  assert.equal(b!.data.title, "Bill"); assert.equal(b!.data.tax, "none"); assert.equal(b!.data.seller.gstin, "");
  const text = await pdfText((await ok("POST", `/orders/${o.id}/invoice`, cust)).path);
  if (text) { assert.ok(text.includes("not registered under GST")); assert.ok(text.includes("Chips")); }
  const c = await order([[chips, 1]]);
  await ok("POST", `/orders/${c.id}/cancel`, cust, {});
  assert.equal((await call("POST", `/orders/${c.id}/invoice`, cust)).body.error.message, "This order has no bill.");
});

test("numbers stay unique and gapless when many orders leave at once", async () => {
  const vos: number[] = [];
  for (let i = 0; i < 12; i++) { const v = (await order([[chips, 1]])).vendorOrders[0].id; await move(v, "accepted", "packed"); vos.push(v); }
  await Promise.all(vos.map((v) => move(v, "out_for_delivery")));
  const n = (await mod.db.many("SELECT number FROM invoices WHERE number LIKE $1", [`S${shopId}-%`])).map((r) => Number(r.number.split("-")[2])).sort((a, b) => a - b);
  assert.deepEqual(n, n.map((_, i) => i + 1));
  assert.equal(n.length, 13);
});

/** The books must agree with each other after anything that moves money. */
async function booksAgree() {
  const bad = await mod.db.many(`SELECT vo.id, vo.net_earning, l.sum FROM vendor_orders vo JOIN (SELECT vendor_order_id, sum(amount) AS sum FROM vendor_ledger
    WHERE type LIKE 'sale%' OR type LIKE 'commission%' GROUP BY 1) l ON l.vendor_order_id=vo.id WHERE vo.net_earning <> l.sum`);
  assert.deepEqual(bad, [], "ledger = net earning");
  const credits = await mod.db.many(`SELECT r.id, r.amount, sum((i.data->>'total')::int) AS credited FROM refunds r JOIN invoices i ON i.refund_id=r.id GROUP BY r.id HAVING r.amount <> sum((i.data->>'total')::int)`);
  assert.deepEqual(credits, [], "credit notes = money refunded");
}
const TCS = [...DIGITS].map((c) => `07CCCCC2222C1C${c}`).find(isTcsGstin)!;
let gstShop = "", gstShopId = 0, tea = 0, water = 0;

test("GST on commission comes out of the shop's earning; TCS follows the setting", async () => {
  gstShop = await join("9000000003");
  gstShopId = (await ok("POST", "/vendor/register", gstShop, { storeName: "=Tea House", ownerName: "Meena", address: "7 Market, Delhi", pincode: "110001", gstin: OTHER })).vendor.id;
  await ok("POST", `/admin/vendors/${gstShopId}/status`, admin, { status: "approved" });
  const p = { categoryId: cat, unit: "250 g", mrp: 99900, stock: 500 };
  tea = (await ok("POST", "/vendor/products", gstShop, { ...p, name: "Tea", price: 10501, hsn: "0902", gstBps: 500 })).id;
  water = (await ok("POST", "/vendor/products", gstShop, { ...p, name: "Curd", price: 3333, hsn: "0403", gstBps: 0 })).id;
  assert.equal((await call("PUT", "/admin/settings", admin, { ...settings, tcsMode: "all" })).status, 400, "needs the TCS registration");
  assert.equal((await call("PUT", "/admin/settings", admin, { ...settings, tcsMode: "all", tcsGstin: PLATFORM })).status, 400, "an ordinary GSTIN is not a TCS one");
  await ok("PUT", "/admin/settings", admin, { ...settings, tcsMode: "collected", tcsGstin: TCS });

  const o = await order([[tea, 3], [water, 1]]), vo = o.vendorOrders[0];
  assert.ok(!Object.keys(vo).some((k) => /commission|earning|^net/i.test(k)), "customers never see commission");
  await dispatch(vo.id); await move(vo.id, "delivered");
  const seen = await ok("GET", `/vendor/orders/${vo.id}`, gstShop); // items 31503 + 3333 = 34836; 10% = 3484; 18% of that = 627.12, made even
  assert.deepEqual([seen.commission, seen.commissionGst, seen.vendorEarning], [3484, 628, 34836 - 3484 - 628]);
  assert.equal((await mod.db.many("SELECT 1 FROM tcs_entries")).length, 0, "the shop kept the cash");

  await ok("PUT", "/admin/settings", admin, { ...settings, codCollector: "platform" });
  const o2 = await order([[tea, 3], [water, 1]]); await dispatch(o2.vendorOrders[0].id); await move(o2.vendorOrders[0].id, "delivered");
  const [e] = await mod.db.many("SELECT * FROM tcs_entries");
  assert.equal(e!.value, 31503 - 1500, "curd is exempt; tea without its 5% GST"); // 31503 * 5 / 105 = 1500.14
  assert.deepEqual([e!.cgst, e!.sgst, e!.igst], [75, 75, 0]); // 0.25% of 30003 = 75.0
  const b = (await mod.db.one("SELECT sum(amount) AS b FROM vendor_ledger WHERE vendor_order_id=$1", [o2.vendorOrders[0].id]))!.b;
  assert.equal(b, 34836 - 3484 - 628 - 150);
  const own = await order([[soap, 1]]); await dispatch(own.vendorOrders[0].id); await move(own.vendorOrders[0].id, "delivered");
  assert.equal((await mod.db.many("SELECT 1 FROM tcs_entries")).length, 1, "none on your own sales");
  const small = await order([[chips, 2]]); await dispatch(small.vendorOrders[0].id); await move(small.vendorOrders[0].id, "delivered");
  const un = (await mod.db.one("SELECT * FROM tcs_entries WHERE vendor_id=$1", [shopId]))!;
  assert.deepEqual([un.registered, un.value, un.cgst, un.igst], [false, 4000, 0, 0], "reported, but nothing collected");
  await booksAgree();
});

test("single items can be refunded in steps, and the parts add up to the whole", async () => {
  const o = await order([[tea, 3], [water, 1]]), vo = o.vendorOrders[0].id;
  await dispatch(vo); await move(vo, "delivered");
  const refund = (part?: unknown) => call("POST", `/admin/vendor-orders/${vo}/refund`, admin, { reason: "Damaged", part });
  const items = await mod.db.many("SELECT id FROM order_items WHERE vendor_order_id=$1 ORDER BY id", [vo]), t = items[0]!.id, w = items[1]!.id;
  assert.equal((await refund({ items: [], delivery: false })).body.error.code, "nothing");
  assert.equal((await refund({ items: [{ id: t, qty: 4 }], delivery: false })).body.error.code, "too_many");
  assert.equal((await refund({ items: [{ id: 1, qty: 1 }], delivery: false })).status, 404, "an item of another order");
  assert.equal((await refund({ items: [{ id: t, qty: 1 }], delivery: false })).status, 200);
  const stage = async () => (await mod.db.one("SELECT status, refunded_subtotal, refunded_commission, refunded_commission_gst, net_sales, net_commission, net_earning FROM vendor_orders WHERE id=$1", [vo]))!;
  assert.deepEqual([(await stage()).status, (await stage()).refundedSubtotal], ["delivered", 10501]);
  await booksAgree();
  assert.equal((await refund({ items: [{ id: t, qty: 1 }, { id: w, qty: 1 }], delivery: false })).status, 200);
  assert.equal((await refund({ items: [{ id: w, qty: 1 }], delivery: false })).body.error.code, "too_many");
  const seen = await ok("GET", `/orders/${o.id}`, cust);
  assert.equal(seen.vendorOrders[0].refunds.length, 2);
  assert.deepEqual([seen.vendorOrders[0].refund.amount, seen.vendorOrders[0].refund.status], [10501 * 2 + 3333, "pending"]);
  assert.equal((await refund()).status, 200, "the rest");
  assert.deepEqual(Object.values(await stage()), ["refunded", 34836, 3484, 628, 0, 0, 0]);
  assert.equal((await refund()).status, 409);
  const sums = (await mod.db.one("SELECT sum(value) AS v, sum(cgst) AS c, sum(sgst) AS s FROM tcs_entries WHERE vendor_order_id=$1", [vo]))!;
  assert.deepEqual([sums.v, sums.c, sums.s], [0, 0, 0]);
  assert.equal((await mod.db.one("SELECT sum(amount) AS b FROM vendor_ledger WHERE vendor_order_id=$1", [vo]))!.b, 0);
  const tax = { invoice: [0, 0], credit_note: [0, 0] } as Record<string, number[]>;
  for (const b of await bills(vo)) if (b.seller === "shop") for (const l of b.data.lines) { tax[b.kind]![0]! += l.cgst; tax[b.kind]![1]! += l.taxable; }
  assert.deepEqual(tax.invoice, tax.credit_note);
  assert.equal((await mod.db.one("SELECT sum(amount) AS b FROM platform_ledger WHERE vendor_order_id=$1", [vo]))!.b, 0);
  await booksAgree();
});

test("business buyers get their GSTIN on the bill", async () => {
  const buyer = fake("27", "DDDDD3333D"), q = await ok("POST", "/cart/quote", "", { pincode: "110001", items: [{ productId: tea, qty: 1 }] });
  const body = { addressId: home, items: [{ productId: tea, qty: 1 }], paymentMethod: "cod", expectedTotal: q.total, idempotencyKey: "b2b-key-1" };
  assert.equal((await call("POST", "/orders", cust, { ...body, buyerGstin: "BAD", buyerName: "X" })).status, 400);
  assert.equal((await call("POST", "/orders", cust, { ...body, buyerGstin: buyer })).status, 400, "name needed");
  const cafe = { buyerGstin: buyer, buyerName: "Asha Cafe", buyerAddress: "2 Hill Road, Mumbai, 400001" };
  assert.equal((await call("POST", "/orders", cust, { ...body, ...cafe, buyerAddress: "2 Hill Road, Mumbai" })).status, 400, "pincode needed");
  assert.match((await call("POST", "/orders", cust, { ...body, ...cafe, buyerAddress: "5 Park Street, Delhi 110001" })).body.error.message, /Maharashtra.*Delhi/);
  const o = await ok("POST", "/orders", cust, { ...body, ...cafe }), vo = o.vendorOrders[0].id;
  assert.equal((await ok("GET", "/me", cust)).businessGstin, buyer, "offered again next time");
  await dispatch(vo);
  const [goods, delivery] = await bills(vo);
  assert.deepEqual([goods!.data.buyer.name, goods!.data.buyer.gstin, goods!.data.tax], ["Asha Cafe", buyer, "cgst_sgst"], "goods: where they are delivered");
  assert.equal(delivery!.data.tax, "igst", "delivery service: where the buyer is registered");
  const text = await pdfText((await ok("POST", `/orders/${o.id}/invoice`, cust)).path);
  if (text) assert.ok(text.includes(buyer) && text.includes("Hill Road") && text.includes("Deliver to"));
});

test("each finished month of commission is billed once", async () => {
  const { billCommission } = await import("../src/services/invoices.js");
  assert.equal(await billCommission(), 0, "this month is not over");
  await mod.db.run("UPDATE vendor_ledger SET created_at = created_at - interval '40 days'");
  await Promise.all([billCommission(), billCommission()]);
  assert.equal(await billCommission(), 0);
  const list = await ok("GET", "/vendor/commission-bills", gstShop);
  assert.deepEqual(list.map((b: any) => b.kind).sort(), ["credit_note", "invoice"]);
  const inv = (await mod.db.one("SELECT data FROM invoices WHERE vendor_id=$1 AND kind='invoice'", [gstShopId]))!.data;
  const led = (await mod.db.one("SELECT -sum(amount) FILTER (WHERE type='commission') AS c, -sum(amount) FILTER (WHERE type='commission_gst') AS g FROM vendor_ledger WHERE vendor_id=$1", [gstShopId]))!;
  assert.deepEqual([inv.lines[0].taxable, inv.lines[0].cgst + inv.lines[0].sgst, inv.buyer.gstin], [led.c, led.g, OTHER]);
  assert.equal((await call("POST", `/vendor/commission-bills/${list[0].id}/link`, shop)).status, 404, "another shop's bill");
  const text = await pdfText((await ok("POST", `/vendor/commission-bills/${list[0].id}/link`, gstShop)).path);
  if (text) assert.ok(text.includes("998599") && !text.includes("Sold through"));
  await mod.db.run("UPDATE vendor_ledger SET created_at = created_at + interval '40 days'");
});

test("monthly report adds up to the bills, for you and for each shop", async () => {
  const month = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);
  const get = (seller: string | number) => ok("GET", `/admin/gst?month=${month}&seller=${seller}`, admin);
  const [mine, all, one, two] = [await get("mine"), await get("all"), await get(gstShopId), await get(shopId)];
  assert.equal(mine.totals.total + one.totals.total + two.totals.total, all.totals.total);
  for (const r of [mine, all, one]) for (const k of ["taxable", "cgst", "sgst", "igst", "total"]) {
    assert.equal(r.rows.reduce((a: number, x: any) => a + x[k], 0), r.totals[k]);
    assert.equal(r.hsn.reduce((a: number, x: any) => a + x[k], 0), r.totals[k]);
  }
  assert.equal(all.missing.length, 0);
  const t = all.gstr8.find((x: any) => x.sellerNo === OTHER);
  assert.equal(t.net, t.supplied - t.returned);
  assert.equal((await call("GET", "/admin/gst?month=2026-13", admin)).status, 400);
  const { path: link } = await ok("POST", "/admin/gst/export", admin, { month, seller: "all", file: "bills" });
  const r = await fetch(root + link);
  assert.match(r.headers.get("content-type")!, /csv/);
  const bytes = Buffer.from(await r.arrayBuffer()), text = bytes.toString();
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], "Excel reads it as UTF-8");
  assert.ok(text.includes("'=Tea House") && !text.includes(",=Tea"), "names cannot run as formulas");
  assert.equal(text.trim().split("\r\n").length, all.rows.length + 1);
  for (const file of ["hsn", "gstr8"]) await ok("POST", "/admin/gst/export", admin, { month, seller: "mine", file });
  assert.equal((await call("GET", `/admin/gst?month=${month}`, cust)).status, 401);
});

/** A signed QR code as the e-invoice portal returns it; the shape is copied from a real one. */
const signedQr = (doc: any, irn: string, over = {}) => ["{\"alg\":\"RS256\"}", JSON.stringify({ iss: "NIC", data: JSON.stringify({
  SellerGstin: doc.SellerDtls.Gstin, BuyerGstin: doc.BuyerDtls.Gstin, DocNo: doc.DocDtls.No, DocTyp: doc.DocDtls.Typ, DocDt: doc.DocDtls.Dt, TotInvVal: doc.ValDtls.TotInvVal,
  ItemCnt: doc.ItemList.length, MainHsnCode: doc.ItemList[0].HsnCd, Irn: irn, IrnDt: "2026-12-29 10:00:00", ...over }) }), "signature"].map((p) => Buffer.from(p).toString("base64url")).join(".");
const keepJson = (name: string, v: unknown) => { if (process.env.KEEP_PDF) writeFileSync(path.join(process.env.KEEP_PDF, name), JSON.stringify(v, null, 1)); };
const download = async (link: string) => { const r = await fetch(root + link); assert.match(r.headers.get("content-disposition")!, /attachment/); return (await r.json()) as any; };
const p2 = (n: number) => Math.round(n * 100);

test("e-invoices: file for the portal, then number and QR code on the bill", async () => {
  const buyer = { buyerGstin: fake("27", "DDDDD3333D"), buyerName: "Asha Cafe", buyerAddress: "2 Hill Road, Mumbai, 400001" };
  const b2b = async (id: number, qty: number) => {
    const items = [{ productId: id, qty }], q = await ok("POST", "/cart/quote", "", { pincode: "110001", items });
    const o = await ok("POST", "/orders", cust, { addressId: home, items, paymentMethod: "cod", expectedTotal: q.total, idempotencyKey: `einv-key-${++key}`, ...buyer });
    await dispatch(o.vendorOrders[0].id);
    return o;
  };
  await b2b(tea, 1);
  assert.deepEqual(await ok("GET", "/admin/einvoices", admin), [], "off until turned on");
  const s = (await mod.db.one("SELECT * FROM settings"))!, shopRow = (await mod.db.one("SELECT * FROM vendors WHERE id=$1", [gstShopId]))!;
  await ok("PUT", "/admin/settings", admin, { ...settings, codCollector: "platform", einvoice: true });
  await ok("PUT", `/admin/vendors/${gstShopId}`, admin, { storeName: shopRow.storeName, address: shopRow.address, pincode: shopRow.pincode, commissionBps: null, areaIds: [delhi], einvoice: true });
  assert.equal(s.tcsGstin, TCS);
  const o = await b2b(tea, 3), vo = o.vendorOrders[0].id;
  await order([[tea, 1]]).then((x) => dispatch(x.vendorOrders[0].id)); // a consumer: no e-invoice
  let list = await ok("GET", "/admin/einvoices", admin);
  assert.deepEqual(list.map((x: any) => [x.sellerGstin, !!x.problem]), [[OTHER, true], [PLATFORM, false]], "only bills after the switch, to businesses");
  assert.match(list[0].problem, /6 digits/);
  const pdf = async () => pdfText((await ok("POST", `/orders/${o.id}/invoice`, cust)).path);
  let text = await pdf();
  if (text) assert.ok(text.includes("not received yet"));

  await ok("POST", "/admin/vendor-orders/" + vo + "/cancel", admin, { reason: "Refused" }); // credit notes need numbers too
  await mod.db.run("UPDATE invoices SET data = replace(data::text, '\"0902\"', '\"090210\"')::jsonb");
  await mod.db.run("UPDATE products SET hsn='090210' WHERE id=$1", [tea]);
  list = await ok("GET", "/admin/einvoices", admin);
  assert.deepEqual(list.map((x: any) => x.problem), ["", "", "", ""]);
  const file = await download((await ok("POST", "/admin/einvoices/file", admin, { gstin: OTHER })).path);
  keepJson("einvoice.json", file);
  const [inv, crn] = file;
  assert.deepEqual([file.length, inv.DocDtls.Typ, crn.DocDtls.Typ, crn.RefDtls.PrecDocDtls[0].InvNo], [2, "INV", "CRN", inv.DocDtls.No]);
  assert.deepEqual([inv.BuyerDtls.Pos, inv.BuyerDtls.Stcd, inv.BuyerDtls.Pin, inv.BuyerDtls.Loc, inv.ShipDtls.Stcd, inv.TranDtls.EcmGstin], ["07", "27", 400001, "Mumbai", "07", TCS]);
  const sum = (k: string) => inv.ItemList.reduce((a: number, i: any) => a + p2(i[k]), 0);
  assert.equal(sum("TotItemVal"), p2(inv.ValDtls.TotInvVal));
  assert.equal(sum("AssAmt") + sum("CgstAmt") + sum("SgstAmt") + sum("IgstAmt"), sum("TotItemVal"));
  for (const i of inv.ItemList) assert.ok(Math.abs(i.UnitPrice * i.Qty - i.TotAmt) <= 0.01 * i.Qty);

  const irn = "ab".repeat(32), send = (codes: string[]) => ok("POST", "/admin/einvoices/numbers", admin, { codes });
  assert.equal((await send([signedQr(inv, irn, { TotInvVal: 1 })])).saved, 0, "another amount");
  assert.equal((await send([signedQr(inv, irn, { SellerGstin: DELHI })])).saved, 0, "another seller");
  assert.equal((await send(["a.b.c"])).saved, 0);
  assert.deepEqual(await send([signedQr(inv, irn)]), { saved: 1, problems: [] });
  assert.deepEqual(await send([signedQr(inv, irn)]), { saved: 1, problems: [] }, "the same file twice is fine");
  assert.equal((await send([signedQr(inv, "cd".repeat(32))])).saved, 0, "a number never changes");
  assert.equal((await send([signedQr(crn, irn)])).saved, 0, "one number, one bill");
  assert.equal((await ok("GET", "/admin/einvoices", admin)).length, 3);
  text = await pdf();
  if (text) assert.ok(text.replace(/\s/g, "").includes(irn));
  assert.equal((await call("POST", "/vendor/einvoices/numbers", gstShop, { codes: ["a.b.c"] })).status, 404);
});

test("GSTR-1 and GSTR-8 files add up to the bills", async () => {
  const month = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);
  const get = async (file: string, seller: string | number) => { const r = await ok("POST", "/admin/gst/export", admin, { month, seller, file }); return { ...r, json: await download(r.path) }; };
  for (const [seller, gstin] of [["mine", PLATFORM], [gstShopId, OTHER]] as const) {
    const { json: g, notes } = await get("gstr1-json", seller);
    keepJson(`gstr1-${seller}.json`, g);
    assert.deepEqual([g.gstin, g.fp, notes], [gstin, month.slice(5) + month.slice(0, 4), []]);
    const want = { txval: 0, tax: 0, exempt: 0 };
    for (const b of await mod.db.many("SELECT * FROM invoices WHERE data->'seller'->>'gstin'=$1 AND to_char(issued_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM')=$2", [gstin, month])) for (const l of b.data.lines) {
      const sign = b.kind === "invoice" ? 1 : -1;
      if (l.gstBps) { want.txval += sign * l.taxable; want.tax += sign * (l.cgst + l.sgst + l.igst); } else want.exempt += sign * l.taxable;
    }
    const got = { txval: 0, tax: 0, exempt: 0 };
    const take = (d: any, sign = 1) => { got.txval += sign * p2(d.txval); got.tax += sign * (p2(d.iamt ?? 0) + p2(d.camt ?? 0) + p2(d.samt ?? 0)); };
    for (const c of g.b2b ?? []) for (const i of c.inv) for (const x of i.itms) take(x.itm_det);
    for (const c of g.cdnr ?? []) for (const n of c.nt) for (const x of n.itms) take(x.itm_det, -1);
    for (const x of g.b2cs ?? []) take(x);
    for (const x of g.nil?.inv ?? []) got.exempt += p2(x.expt_amt);
    assert.deepEqual(got, want, `tables 4 to 9 of ${seller}`);
    const h = [...(g.hsn.hsn_b2b ?? []), ...(g.hsn.hsn_b2c ?? [])];
    assert.equal(h.reduce((a, x) => a + p2(x.txval), 0), want.txval + want.exempt, "HSN table");
    const issued = g.doc_issue.doc_det.flatMap((d: any) => d.docs).reduce((a: number, d: any) => a + d.totnum, 0);
    assert.equal(issued, (await mod.db.one("SELECT count(*) AS n FROM invoices WHERE data->'seller'->>'gstin'=$1 AND to_char(issued_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM')=$2", [gstin, month]))!.n);
    assert.equal(!!g.supeco, gstin === OTHER, "only a shop reports sales through a marketplace");
  }
  const credit = { igst: 100, cgst: 5050, sgst: 5050 }, giveBack = { igst: 0, cgst: 50, sgst: 50 };
  const three = (seller: string | number, over = {}) => call("POST", "/admin/gst/export", admin, { month, seller, file: "gstr3b-json", credit, giveBack, ...over });
  for (const seller of ["mine", gstShopId]) {
    const r = await three(seller), g = await download(r.body.path), one = (await get("gstr1-json", seller)).json;
    keepJson(`gstr3b-${seller}.json`, g);
    const docs = (list: any[], key: string) => (list ?? []).flatMap((c: any) => c[key]).flatMap((i: any) => i.itms.map((x: any) => x.itm_det));
    const net = (k: string) => [...docs(one.b2b, "inv"), ...docs(one.b2cl, "inv"), ...(one.b2cs ?? [])].reduce((a, x) => a + p2(x[k] ?? 0), 0)
      - [...docs(one.cdnr, "nt"), ...(one.cdnur ?? []).flatMap((n: any) => n.itms.map((x: any) => x.itm_det))].reduce((a, x) => a + p2(x[k] ?? 0), 0);
    for (const k of ["txval", "iamt", "camt", "samt"]) assert.equal(p2(g.sup_details.osup_det[k]), net(k), `3B and GSTR-1 agree on ${k}`);
    assert.equal(p2(g.sup_details.osup_nil_exmp.txval), (one.nil?.inv ?? []).reduce((a: number, x: any) => a + p2(x.expt_amt), 0));
    assert.equal(g.inter_sup.unreg_details.reduce((a: number, x: any) => a + p2(x.iamt), 0), (one.b2cs ?? []).reduce((a: number, x: any) => a + p2(x.iamt ?? 0), 0));
    assert.deepEqual(g.itc_elg.itc_net, { iamt: 1, camt: 50, samt: 50, csamt: 0 });
    assert.ok(r.body.notes.some((n: string) => n.includes("GSTR-1 first")));
  }
  assert.equal((await three("mine", { giveBack: { igst: 101, cgst: 0, sgst: 0 } })).body.error.code, "give_back");
  assert.equal((await three("mine", { credit: { igst: -1, cgst: 0, sgst: 0 } })).status, 400);
  assert.equal((await three("all")).status, 400);
  assert.equal((await three(shopId)).status, 400);
  assert.equal((await call("POST", "/admin/gst/export", admin, { month, seller: "all", file: "gstr1-json" })).status, 400);
  assert.equal((await call("POST", "/admin/gst/export", admin, { month, seller: shopId, file: "gstr1-json" })).status, 400, "no GSTIN, no return");
  const { json: e, notes } = await get("gstr8-json", "mine");
  keepJson("gstr8.json", e);
  const all = (await mod.db.one("SELECT sum(value) AS v, sum(cgst+sgst+igst) AS t FROM tcs_entries WHERE registered"))!;
  assert.deepEqual([e.gstin, e.tcs.reduce((a: number, x: any) => a + p2(x.amt), 0), e.tcs.reduce((a: number, x: any) => a + p2(x.camt + x.samt + x.iamt), 0)], [TCS, all.v, all.t]);
  for (const x of e.tcs) assert.equal(p2(x.supR) - p2(x.retsupR) + p2(x.supU) - p2(x.retsupU), p2(x.amt));
  assert.ok(!e.urd && notes[0].includes("ENROLMENT0001"), "a number the portal would refuse is left out, and said so");
  await mod.db.run("UPDATE tcs_entries SET seller_no='071234567890ES1' WHERE NOT registered");
  const { json: e2, notes: n2 } = await get("gstr8-json", "mine");
  keepJson("gstr8.json", e2);
  assert.deepEqual([e2.urd[0].eid, n2], ["071234567890ES1", []]);
});

test("a large sale to a consumer in another state is listed one by one, and so is its credit note", async () => {
  const { gstr1 } = await import("../src/services/gstFiling.js"), month = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);
  await mod.db.run("UPDATE products SET price=6000000, mrp=6000000 WHERE id=$1", [soap]);
  const o = await order([[soap, 2]], away, "201301"), vo = o.vendorOrders[0].id;
  await dispatch(vo); await move(vo, "delivered");
  const item = (await mod.db.one("SELECT id FROM order_items WHERE vendor_order_id=$1", [vo]))!.id;
  await ok("POST", `/admin/vendor-orders/${vo}/refund`, admin, { reason: "Broken", part: { items: [{ id: item, qty: 1 }], delivery: false } });
  const own = (await mod.db.one("SELECT gstin FROM vendors WHERE is_platform_store"))!.gstin, biz = (await mod.db.one("SELECT business_gstin FROM settings"))!.businessGstin;
  if (own !== biz) await mod.db.run("UPDATE settings SET business_gstin=$1", [own]);
  const g = (await gstr1(month, "mine")).file as any;
  keepJson("gstr1-large.json", g);
  const zero = { igst: 0, cgst: 0, sgst: 0 }, b3 = (await (await import("../src/services/gstFiling.js")).gstr3b(month, "mine", zero, zero)).file;
  keepJson("gstr3b-large.json", b3);
  const large = b3.inter_sup.unreg_details.find((x) => x.pos === "09")!;
  assert.ok(large.txval > 50000 && large.txval < 60000, "one of the two came back");
  await mod.db.run("UPDATE settings SET business_gstin=$1", [biz]);
  assert.deepEqual([g.b2cl[0].pos, g.b2cl[0].inv[0].val, g.b2cl[0].inv[0].itms[0].itm_det.rt], ["09", 120000, 18]);
  assert.deepEqual([g.cdnur[0].typ, g.cdnur[0].val], ["B2CL", 60000], "even though the note itself is small");
});

test("items can be taken out before dispatch", async () => {
  const stock = async (id: number) => (await mod.db.one("SELECT stock FROM products WHERE id=$1", [id]))!.stock;
  const o = await order([[tea, 3], [water, 2]]), vo = o.vendorOrders[0].id, seen = await ok("GET", `/vendor/orders/${vo}`, gstShop);
  const [t, w] = seen.items, url = `/vendor/orders/${vo}/remove-items`, body = { items: [{ id: t.id, qty: 1 }], subtotal: seen.subtotal, outOfStock: false, reason: "Not available" };
  const before = await stock(tea);
  assert.equal((await call("POST", url, shop, body)).status, 404, "another shop");
  assert.equal((await call("POST", url, gstShop, { ...body, items: [{ id: t.id, qty: 4 }] })).status, 400);
  assert.equal((await call("POST", url, gstShop, { ...body, items: [{ id: t.id, qty: 3 }, { id: w.id, qty: 2 }] })).body.error.code, "nothing_left");
  const both = await Promise.all([call("POST", url, gstShop, body), call("POST", url, gstShop, body)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], "a double tap removes once");
  let now = await ok("GET", `/vendor/orders/${vo}`, gstShop);
  assert.deepEqual([now.subtotal, now.collectCash, now.commission + now.commissionGst + now.vendorEarning], [seen.subtotal - 10501, seen.total - 10501, now.subtotal]);
  assert.equal(await stock(tea), before + 1);
  await move(vo, "accepted", "packed");
  await ok("POST", `/admin/vendor-orders/${vo}/remove-items`, admin, { items: [{ id: w.id, qty: 2 }], subtotal: now.subtotal, outOfStock: true, reason: "Not available" });
  assert.equal(await stock(water), 0);
  await move(vo, "out_for_delivery");
  assert.equal((await call("POST", url, gstShop, { ...body, subtotal: 21002 })).body.error.code, "bad_status", "too late");
  const goods = (await bills(vo))[0]!.data;
  assert.deepEqual([goods.lines.length, goods.lines[0].qty, goods.total], [1, 2, 21002], "the bill shows what was sent");
  await move(vo, "delivered");
  const c = (await ok("GET", `/orders/${o.id}`, cust)).vendorOrders[0];
  assert.deepEqual([c.removals.map((m: any) => m.qty), c.refunds, c.total], [[1, 2], null, 21002 + 2500]);
  await ok("POST", `/admin/vendor-orders/${vo}/refund`, admin, { reason: "Broken" }); // the rest still refunds exactly
  assert.equal((await mod.db.one("SELECT sum(amount) AS b FROM vendor_ledger WHERE vendor_order_id=$1", [vo]))!.b, 0);
  await booksAgree();

  // Paid by UPI: the difference goes to Refunds.
  await mod.db.run("UPDATE products SET stock=50 WHERE id=$1", [water]);
  const u = await order([[tea, 1], [water, 1]]), uv = u.vendorOrders[0];
  await mod.db.run("UPDATE orders SET payment_method='upi', payment_status='verified' WHERE id=$1", [u.id]);
  await ok("POST", `/admin/vendor-orders/${uv.id}/remove-items`, admin, { items: [{ id: uv.items.find((i: any) => i.name === "Curd").id, qty: 1 }], subtotal: uv.subtotal, outOfStock: true, reason: "Not available" });
  await ok("POST", `/admin/vendor-orders/${uv.id}/cancel`, admin, { reason: "Closed" });
  const back = await mod.db.many("SELECT amount FROM refunds WHERE vendor_order_id=$1 ORDER BY id", [uv.id]);
  assert.deepEqual(back.map((r) => r.amount), [3333, uv.total - 3333], "together: what was paid");
});

test("bills are private and links expire", async () => {
  const o = await order([[chips, 1]]);
  await dispatch(o.vendorOrders[0].id);
  const stranger = await join("9222222222");
  assert.equal((await call("POST", `/orders/${o.id}/invoice`, stranger)).status, 404);
  assert.equal((await call("POST", `/vendor/orders/${o.vendorOrders[0].id}/invoice`, owner)).status, 404);
  assert.equal((await call("POST", `/admin/orders/${o.id}/invoice`, cust)).status, 401);
  const { path: link } = await ok("POST", `/orders/${o.id}/invoice`, cust);
  assert.equal((await fetch(`${root}/invoices/wrong/x.pdf`)).status, 404);
  await mod.db.run("UPDATE invoice_links SET expires_at = now() - interval '1 second'");
  assert.equal((await fetch(root + link)).status, 404);
  await mod.db.run("UPDATE settings SET invoices_from = now()");
  const old = await order([[chips, 1]]);
  await mod.db.run("UPDATE orders SET created_at = now() - interval '1 day' WHERE id=$1", [old.id]);
  await dispatch(old.vendorOrders[0].id);
  assert.match((await call("POST", `/orders/${old.id}/invoice`, cust)).body.error.message, /before bills were added/);
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import pg from "pg";
import { financialYear, isGstin, splitTax, stateFromPincode } from "../src/lib/gst.js";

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

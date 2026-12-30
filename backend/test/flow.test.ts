import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";

const base = process.env.TEST_DATABASE_SERVER ?? "postgres://sukoon:sukoon@127.0.0.1:5544";
Object.assign(process.env, {
  NODE_ENV: "test", DATABASE_URL: `${base}/sukoon_test`, UPLOAD_DIR: "./uploads/test",
  ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "test-password", OWNER_PHONE: "9000000001",
  MAIL_FROM: "", SMTP_HOST: "", BREVO_API_KEY: "", OWNER_EMAIL: "u9000000001@example.com",
});

let server: Server, url: string, mod: typeof import("../src/db.js"), orders: typeof import("../src/services/orders.js");
let admin = "", owner = "", shop2 = "", cust = "", other = "";
let A = 0, B = 0, addressId = 0, ownId = 0, shop2Id = 0;

type Res = { status: number; body: any };
async function call(method: string, path: string, token = "", body?: unknown): Promise<Res> {
  const form = body instanceof FormData;
  const r = await fetch(url + path, {
    method, headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && !form ? { "content-type": "application/json" } : {}) },
    body: form ? (body as FormData) : body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: r.headers.get("content-type")?.includes("json") ? await r.json() : await r.arrayBuffer() };
}
async function ok(method: string, path: string, token = "", body?: unknown) {
  const r = await call(method, path, token, body);
  assert.ok(r.status < 300, `${method} ${path} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
const person = (phone: string) => ({ name: "Test", phone, email: `u${phone}@example.com`, password: `pass-${phone}` });
async function login(phone: string) {
  const { devCode } = await ok("POST", "/auth/signup/code", "", person(phone));
  return (await ok("POST", "/auth/signup", "", { ...person(phone), code: devCode })).token as string;
}
const stock = async (id: number) => (await mod.db.one("SELECT stock FROM products WHERE id=$1", [id]))!.stock;
const balance = async (v: number) => (await mod.db.one("SELECT coalesce(sum(amount),0) b FROM vendor_ledger WHERE vendor_id=$1", [v]))!.b;
let key = 0;
async function order(items: { productId: number; qty: number }[], paymentMethod: "cod" | "upi", token = cust, addr = addressId) {
  const q = await ok("POST", "/cart/quote", "", { pincode: "110001", items });
  return call("POST", "/orders", token, { addressId: addr, items, paymentMethod, expectedTotal: q.total, idempotencyKey: `test-key-${++key}` });
}
const deliver = async (voId: number, token: string) => {
  for (const status of ["accepted", "packed", "out_for_delivery", "delivered"]) await ok("POST", `/vendor/orders/${voId}/status`, token, { status });
};
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
function paymentForm(utr: string, bytes: Buffer = PNG) {
  const fd = new FormData();
  fd.set("utr", utr);
  fd.set("image", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "s.png");
  return fd;
}

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  await c.query("DROP DATABASE IF EXISTS sukoon_test WITH (FORCE)");
  await c.query("CREATE DATABASE sukoon_test");
  await c.end();
  mod = await import("../src/db.js");
  orders = await import("../src/services/orders.js");
  await (await import("../src/migrations.js")).runMigrations();
  await mod.db.run("UPDATE settings SET cod_max_open=NULL"); // one customer orders a lot here; launch.test.ts checks the limit
  server = (await import("../src/app.js")).createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

  admin = (await ok("POST", "/admin/login", "", { username: "admin", password: "test-password" })).token;
  
  // The owner's account exists from the first start, so they set a password with "Forgot password".
  const { email, password } = person("9000000001");
  const { devCode } = await ok("POST", "/auth/password/code", "", { email });
  owner = (await ok("POST", "/auth/password", "", { email, password, code: devCode })).token;
  shop2 = await login("9000000002"); cust = await login("9111111111"); other = await login("9222222222");
  await ok("POST", "/admin/areas", admin, { name: "CP", city: "Delhi", pincode: "110001", deliveryFee: 2501, freeAbove: 100000, minOrder: 1000, etaMinutes: 15 });
  const cat = await ok("POST", "/admin/categories", admin, { name: "Veg" });
  ownId = (await ok("GET", "/vendor/me", owner)).vendor.id;
  await ok("PUT", `/admin/vendors/${ownId}`, admin, { storeName: "Own", address: "x", pincode: "110001", commissionBps: 0 });
  A = (await ok("POST", "/vendor/products", owner, { categoryId: cat.id, name: "Tomato", unit: "1 kg", mrp: 5000, price: 4000, stock: 10 })).id;

  const applied = await ok("POST", "/vendor/register", shop2, { storeName: "Shop2", ownerName: "S", address: "y", pincode: "110001" });
  shop2Id = applied.vendor.id;
  const product = { categoryId: cat.id, name: "Chips", unit: "90 g", mrp: 3333, price: 3333, stock: 10 };
  assert.equal((await call("POST", "/vendor/products", shop2, product)).status, 403, "unapproved shop cannot sell");
  assert.equal((await call("POST", `/admin/vendors/${shop2Id}/status`, admin, { status: "approved" })).body.error.code, "gst_missing");
  await ok("PUT", `/admin/vendors/${shop2Id}`, admin, { storeName: "Shop2", address: "y", pincode: "110001", commissionBps: null, gstEnrolment: "07TESTENROL0001" });
  await ok("POST", `/admin/vendors/${shop2Id}/status`, admin, { status: "approved" });
  B = (await ok("POST", "/vendor/products", shop2, product)).id;
  await ok("PUT", "/admin/settings", admin, { commissionBps: 1250, upiId: "sukoon@upi", upiName: "Sukoon Mart", codEnabled: true, upiEnabled: true, codCollector: "vendor", paymentWindowMinutes: 30, supportPhone: "" });
  addressId = (await ok("POST", "/addresses", cust, { label: "Home", recipient: "C", phone: "9111111111", line1: "1 St", city: "Delhi", pincode: "110001" })).id;
});
after(async () => { server.close(); await mod.pool.end(); });

test("codes: wrong guesses lock out, codes are single use and tied to their purpose", async () => {
  const p = person("9333333333");
  const { devCode } = await ok("POST", "/auth/signup/code", "", p);
  const wrong = devCode === "111111" ? "222222" : "111111";
  for (let i = 0; i < 5; i++) assert.equal((await call("POST", "/auth/signup", "", { ...p, code: wrong })).body.error.code, "code_wrong");
  assert.equal((await call("POST", "/auth/signup", "", { ...p, code: devCode })).body.error.code, "code_expired");

  const reset = (await ok("POST", "/auth/password/code", "", { email: p.email })).devCode;
  assert.equal((await call("POST", "/auth/signup", "", { ...p, code: reset })).status, 400, "a reset code cannot create an account");
  const c = (await ok("POST", "/auth/signup/code", "", p)).devCode;
  assert.equal((await call("POST", "/auth/signup", "", { ...p, email: "someone@else.com", code: c })).status, 400, "a code only works for its own email");
  await ok("POST", "/auth/signup", "", { ...p, code: c });
  assert.equal((await call("POST", "/auth/signup/code", "", p)).body.error.code, "account_exists");
  await ok("POST", "/auth/password/code", "", { email: p.email });
  assert.equal((await call("POST", "/auth/password/code", "", { email: p.email })).status, 429);
});

test("accounts from before email login can only be opened through the admin", async () => {
  await mod.db.run("INSERT INTO users (phone, email) VALUES ('9444444444', 'u9444444444@example.com')");
  const p = person("9444444444"), creds = { login: p.phone, password: p.password };
  assert.equal((await call("POST", "/auth/signup/code", "", p)).body.error.code, "account_exists");
  assert.equal((await call("POST", "/auth/login", "", creds)).body.error.code, "bad_login");
  const early = (await ok("POST", "/auth/password/code", "", { email: p.email })).devCode;
  assert.equal((await call("POST", "/auth/password", "", { email: p.email, password: p.password, code: early })).status, 400, "unchecked email");
  const u = (await ok("GET", "/admin/customers?q=9444444444", admin)).items[0];
  assert.equal(u.canLogIn, false);
  await ok("POST", `/admin/customers/${u.id}/email`, admin, { email: p.email });
  const { devCode } = await ok("POST", "/auth/password/code", "", { email: p.email });
  await ok("POST", "/auth/password", "", { email: p.email, password: p.password, code: devCode });
  await ok("POST", "/auth/login", "", creds);
});

test("permissions: roles and owners are isolated", async () => {
  assert.equal((await call("GET", "/admin/dashboard", cust)).status, 401);
  assert.equal((await call("GET", "/orders", admin)).status, 401);
  assert.equal((await call("GET", "/vendor/dashboard", cust)).status, 403);
  assert.equal((await call("DELETE", `/vendor/products/${A}`, shop2)).status, 404);
  assert.equal((await call("POST", `/vendor/products/${A}/stock`, shop2, { delta: 5 })).status, 404);
  const o = (await order([{ productId: A, qty: 1 }], "cod")).body;
  assert.equal((await call("GET", `/orders/${o.id}`, other)).status, 404);
  assert.equal((await call("POST", `/orders/${o.id}/cancel`, other, {})).status, 404);
  assert.equal((await call("POST", `/vendor/orders/${o.vendorOrders[0].id}/status`, shop2, { status: "accepted" })).status, 404);
  assert.equal((await order([{ productId: A, qty: 1 }], "cod", other)).status, 404, "cannot use someone else's address");
  await ok("POST", `/orders/${o.id}/cancel`, cust, {});
});

test("COD multi-vendor order: split, commission, stock, ledger, settlement", async () => {
  const [sA, sB, b0] = [await stock(A), await stock(B), await balance(shop2Id)];
  const r = await order([{ productId: A, qty: 2 }, { productId: B, qty: 3 }], "cod");
  assert.equal(r.status, 201);
  const o = r.body;
  assert.equal(o.subtotal, 8000 + 9999);
  assert.equal(o.total, 17999 + 2501);
  assert.equal(o.vendorOrders.length, 2);
  assert.equal(o.vendorOrders.reduce((a: number, v: any) => a + v.total, 0), o.total, "parts add up to the order");
  assert.equal(o.vendorOrders[0].commission, undefined, "customers never see commission");
  assert.deepEqual([await stock(A), await stock(B)], [sA - 2, sB - 3]);

  const vo = o.vendorOrders.find((v: any) => v.vendorId === shop2Id);
  const seen = await ok("GET", `/vendor/orders/${vo.id}`, shop2);
  assert.equal(seen.commission, 1250); // 12.5% of 9999 = 1249.875
  assert.equal(seen.vendorEarning, 9999 - 1250);
  assert.equal((await call("POST", `/vendor/orders/${vo.id}/status`, shop2, { status: "delivered" })).status, 409, "no skipping steps");
  assert.equal(await balance(shop2Id), b0, "nothing booked before delivery");
  // Changing the rate later must not touch an existing order.
  await mod.db.run("UPDATE settings SET commission_bps=5000");
  await deliver(vo.id, shop2);
  await ok("POST", `/vendor/orders/${vo.id}/status`, shop2, { status: "delivered" }); // repeated tap
  await mod.db.run("UPDATE settings SET commission_bps=1250");
  assert.equal(await balance(shop2Id) - b0, -(1250 + vo.deliveryShare), "shop holds the cash, so it owes commission + delivery");
  const owes = -(await balance(shop2Id));
  assert.equal((await call("POST", `/admin/vendors/${shop2Id}/settle`, admin, { amount: owes + 1, note: "x" })).status, 400);
  await ok("POST", `/admin/vendors/${shop2Id}/settle`, admin, { amount: owes, note: "cash" });
  assert.equal(await balance(shop2Id), 0);

  const mine = o.vendorOrders.find((v: any) => v.vendorId === ownId);
  assert.equal((await ok("GET", `/vendor/orders/${mine.id}`, owner)).commission, 0, "own store pays no commission");
});

test("UPI: hidden until verified, UTR reuse blocked, refund reverses the books", async () => {
  const o = (await order([{ productId: B, qty: 1 }], "upi")).body;
  const vo = o.vendorOrders[0].id;
  assert.match(o.upi.uri, /pa=sukoon%40upi.*am=58\.34/);
  assert.equal((await call("GET", `/orders/${o.id}/upi-qr.png`, cust)).status, 200);
  assert.equal((await call("GET", `/vendor/orders/${vo}`, shop2)).status, 404, "unpaid order hidden from the shop");
  assert.equal((await call("POST", `/orders/${o.id}/payment`, cust, paymentForm("123456789012", Buffer.from("<script>")))).body.error.code, "bad_image");
  assert.equal((await ok("POST", `/orders/${o.id}/payment`, cust, paymentForm("123456789012"))).paymentStatus, "submitted");
  assert.equal((await call("POST", `/orders/${o.id}/cancel`, cust, {})).status, 409);

  const pay = async () => (await ok("GET", "/admin/payments?status=submitted", admin)).items[0];
  const p1 = await pay();
  assert.equal((await call("GET", `/admin/payments/${p1.id}/screenshot`, cust)).status, 401);
  assert.equal((await call("GET", `/admin/payments/${p1.id}/screenshot`, admin)).status, 200);
  await ok("POST", `/admin/payments/${p1.id}/review`, admin, { approve: false, note: "not received" });
  await ok("POST", `/orders/${o.id}/payment`, cust, paymentForm("123456789012")); // retry after rejection
  await ok("POST", `/admin/payments/${(await pay()).id}/review`, admin, { approve: true });

  const o2 = (await order([{ productId: B, qty: 1 }], "upi")).body;
  assert.equal((await call("POST", `/orders/${o2.id}/payment`, cust, paymentForm("123456789012"))).body.error.code, "utr_used");
  await ok("POST", `/orders/${o2.id}/cancel`, cust, {});

  const b0 = await balance(shop2Id);
  await deliver(vo, shop2);
  assert.equal(await balance(shop2Id) - b0, 3333 - 417, "platform holds the money and owes the earning");
  const commission = async () => (await ok("GET", "/admin/dashboard", admin)).commission;
  const c0 = await commission();
  await ok("POST", `/admin/vendor-orders/${vo}/refund`, admin, { reason: "damaged" });
  assert.equal(await balance(shop2Id), b0);
  assert.equal(await commission(), c0 - 417);
  const refund = (await ok("GET", "/admin/refunds?status=pending", admin)).items[0];
  assert.equal(refund.amount, 3333 + 2501);
  await ok("POST", `/admin/refunds/${refund.id}/resolve`, admin, { status: "processed", reference: "UTR1" });
  assert.equal((await call("POST", `/admin/refunds/${refund.id}/resolve`, admin, { status: "processed", reference: "UTR1" })).status, 404);
});

test("vendor cancels a paid order: stock back, refund queued", async () => {
  const s = await stock(B);
  const o = (await order([{ productId: B, qty: 2 }], "upi")).body;
  await ok("POST", `/orders/${o.id}/payment`, cust, paymentForm("999999999999"));
  const p = (await ok("GET", "/admin/payments?status=submitted", admin)).items[0];
  await ok("POST", `/admin/payments/${p.id}/review`, admin, { approve: true });
  await ok("POST", `/vendor/orders/${o.vendorOrders[0].id}/cancel`, shop2, { reason: "No stock" });
  assert.equal(await stock(B), s);
  const seen = await ok("GET", `/orders/${o.id}`, cust);
  assert.equal(seen.status, "cancelled");
  assert.equal(seen.vendorOrders[0].refund.amount, o.total);
});

test("unpaid UPI order expires and releases stock", async () => {
  const s = await stock(A);
  const o = (await order([{ productId: A, qty: 2 }], "upi")).body;
  assert.equal(await stock(A), s - 2);
  assert.equal(await orders.expireUnpaid(), 0);
  await mod.db.run("UPDATE orders SET payment_due_at = now() - interval '1 minute' WHERE id=$1", [o.id]);
  assert.equal(await orders.expireUnpaid(), 1);
  assert.equal(await stock(A), s);
  assert.equal((await call("POST", `/orders/${o.id}/payment`, cust, paymentForm("888888888888"))).body.error.code, "order_cancelled");
});

test("no overselling under concurrency; retries are idempotent; stale prices are rejected", async () => {
  await mod.db.run("UPDATE products SET stock=5 WHERE id=$1", [A]);
  const rs = await Promise.all(Array.from({ length: 12 }, () => order([{ productId: A, qty: 1 }], "cod")));
  assert.equal(rs.filter((r) => r.status === 201).length, 5);
  assert.equal(await stock(A), 0);

  await mod.db.run("UPDATE products SET stock=5 WHERE id=$1", [A]);
  const body = { addressId, items: [{ productId: A, qty: 1 }], paymentMethod: "cod", expectedTotal: 6501, idempotencyKey: "same-key-1" };
  const same = await Promise.all([1, 2, 3].map(() => call("POST", "/orders", cust, body)));
  assert.equal(new Set(same.map((r) => r.body.id)).size, 1);
  assert.equal(await stock(A), 4);
  assert.equal((await call("POST", "/orders", cust, { ...body, expectedTotal: 1, idempotencyKey: "same-key-2" })).body.error.code, "cart_changed");
});

test("catalogue respects area, search and shop state", async () => {
  const list = async (qs: string) => (await ok("GET", `/products?${qs}`)).items.map((p: any) => p.name);
  assert.deepEqual(await list("pincode=110001&q=tom"), ["Tomato"]);
  assert.deepEqual(await list("pincode=842001"), [], "far away and in another state");
  assert.deepEqual(await list("pincode=110001&q=%25"), [], "wildcards are escaped");
  await ok("POST", `/admin/vendors/${shop2Id}/status`, admin, { status: "suspended" });
  assert.deepEqual(await list("pincode=110001&q=chips"), []);
  assert.equal((await call("GET", "/products?pincode=abc")).status, 400);
});

test("photos are stored in the database, and private ones are not public", async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const { savePublicImage, savePrivateImage } = await import("../src/services/storage.js");
  const file = { buffer: png } as Express.Multer.File;
  const root = new URL(url).origin;
  const open = await fetch(root + (await savePublicImage(file)));
  assert.equal(open.status, 200);
  assert.equal(open.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await open.arrayBuffer()), png);
  assert.equal((await fetch(`${root}/uploads/${await savePrivateImage(file)}`)).status, 404);
});

test("delivery code: the shop needs it from the customer, never sees it, and is locked out after five wrong ones", async () => {
  const settings = { commissionBps: 1250, upiId: "sukoon@upi", upiName: "Sukoon Mart", codEnabled: true, upiEnabled: true, codCollector: "vendor", paymentWindowMinutes: 30, supportPhone: "" };
  await mod.db.run("UPDATE products SET stock=50 WHERE id = ANY($1)", [[A, B]]);
  await ok("POST", `/admin/vendors/${shop2Id}/status`, admin, { status: "approved" }); // suspended by an earlier test
  const send = async () => {
    const o = (await order([{ productId: B, qty: 1 }], "cod")).body, vo = o.vendorOrders[0].id;
    for (const status of ["accepted", "packed", "out_for_delivery"]) await ok("POST", `/vendor/orders/${vo}/status`, shop2, { status });
    return { id: o.id, vo };
  };
  const finish = (vo: number, code?: string | null) => call("POST", `/vendor/orders/${vo}/status`, shop2, { status: "delivered", code });
  const codeSeen = async (id: number) => (await ok("GET", `/orders/${id}`, cust)).vendorOrders[0].deliveryCode;

  const early = await send(); // sent out while it was off
  assert.equal(await codeSeen(early.id), null);
  await ok("PUT", "/admin/settings", admin, { ...settings, deliveryCode: true });
  await ok("PUT", "/admin/settings", admin, settings); // an older admin panel leaves it out
  assert.equal((await finish(early.vo)).status, 200, "orders already on their way are not held up");

  const a = await send(), code = await codeSeen(a.id);
  assert.match(code, /^\d{4}$/);
  const lists = JSON.stringify([await ok("GET", `/vendor/orders/${a.vo}`, shop2), await ok("GET", "/vendor/orders?tab=active", shop2)]);
  assert.ok(!lists.includes("deliveryCode\"") && lists.includes('"needsCode":true'));
  const wrong = code === "1111" ? "2222" : "1111";
  assert.equal((await finish(a.vo)).body.error.code, "code_needed", "an older app is told what to do");
  assert.equal((await finish(a.vo, wrong)).body.error.code, "code_wrong");
  assert.equal((await finish(a.vo, code)).status, 200);
  assert.equal((await finish(a.vo, wrong)).status, 200, "a repeated tap is harmless");
  assert.equal(await codeSeen(a.id), null, "gone once it is used");

  const b = await send(), bCode = await codeSeen(b.id), bad = bCode === "1111" ? "2222" : "1111";
  const tries = await Promise.all(Array.from({ length: 8 }, () => finish(b.vo, bad)));
  assert.equal(tries.filter((r) => r.body.error.code === "code_wrong").length, 4, "parallel guesses are all counted");
  assert.equal((await finish(b.vo, bCode)).body.error.code, "code_locked");
  await ok("POST", `/admin/vendor-orders/${b.vo}/status`, admin, { status: "delivered" });
  assert.equal((await mod.db.one("SELECT note FROM order_events WHERE vendor_order_id=$1 AND status='delivered'", [b.vo]))!.note, "Without the delivery code");

  const c = await send();
  await ok("PUT", "/admin/settings", admin, { ...settings, deliveryCode: false });
  assert.equal(await codeSeen(c.id), null);
  assert.equal((await finish(c.vo)).status, 200, "turning it off frees orders on their way");
});

test("staff: each login only does its own work, and every change is recorded", async () => {
  const signIn = async (username: string, password: string) => (await ok("POST", "/admin/login", "", { username, password })).token as string;
  const add = async (username: string, role: string) => {
    const { id } = await ok("POST", "/admin/staff", admin, { username, name: username, role, password: "first-pass" });
    const first = await signIn(username.toUpperCase(), "first-pass");
    assert.equal((await call("GET", "/admin/orders", first)).body.error.code, "change_password", "someone else knows this password");
    await ok("POST", "/admin/password", first, { current: "first-pass", password: `own-pass-${username}` });
    return { id, token: first };
  };
  assert.equal((await call("POST", "/admin/staff", admin, { username: "ADMIN", name: "x", role: "orders", password: "first-pass" })).body.error.code, "username_used");
  const o = await add("ravi", "orders"), a = await add("meena", "accounts");
  const status = async (m: string, p: string, t: string, b?: unknown) => (await call(m, p, t, b)).status;

  // Every route is refused unless it is on the list for that role.
  const { admin: router } = await import("../src/routes/admin.js");
  const routes = (router as any).stack.filter((l: any) => l.route && l.route.path !== "/login").flatMap((l: any) => Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route.path.replace(":id", "999999")}`));
  assert.ok(routes.length > 60);
  const open = async (t: string) => { const out: string[] = []; for (const r of routes) { const [m, p] = r.split(" "); if (p === "/logout") continue; if ((await call(m, `/admin${p}`, t, m === "GET" ? undefined : {})).body.error?.code !== "not_allowed") out.push(r.replace("/999999", "/:id")); } return out.sort(); };
  const both = ["GET /dashboard", "GET /me", "GET /orders", "GET /problems", "GET /problems/:id/photo", "POST /orders/:id/invoice", "POST /password", "POST /problems/:id/close", "GET /returns", "GET /returns/:id/photo", "GET /riders", "POST /returns/:id/decline"];
  assert.deepEqual(await open(o.token), [...both, "DELETE /categories/:id", "DELETE /products/:id", "GET /categories", "GET /customers", "GET /products", "GET /settings", "POST /categories", "POST /products/:id/block", "POST /uploads",
    "POST /vendor-orders/:id/cancel", "POST /vendor-orders/:id/failed", "POST /vendor-orders/:id/remove-items", "POST /vendor-orders/:id/status", "PUT /categories/:id", "PUT /products/:id",
    "DELETE /banners/:id", "GET /banners", "GET /reviews", "POST /banners", "POST /returns/:id/approve", "POST /returns/:id/collect", "POST /returns/:id/replace", "POST /reviews/:id/hide", "POST /vendor-orders/:id/rider", "PUT /banners/:id"].sort());
  assert.deepEqual(await open(a.token), [...both, "GET /commission-bills", "GET /einvoices", "GET /gst", "GET /payments", "GET /payments/:id/screenshot", "GET /refunds", "GET /vendors", "GET /vendors/:id/ledger", "POST /commission-bills/:id/link",
    "POST /einvoices/file", "POST /einvoices/numbers", "POST /gst/export", "POST /payments/:id/review", "POST /refunds/:id/online", "POST /refunds/:id/resolve", "POST /vendor-orders/:id/refund", "POST /vendors/:id/settle", "POST /returns/:id/refund", "POST /riders/:id/cash", "POST /riders/:id/pay"].sort());
  for (const p of ["/SETTINGS/", "/staff/", "//settings", "/orders/../settings"]) assert.ok((await status("PUT", `/admin${p}`, o.token, {})) >= 400, p);
  assert.equal(await status("GET", "/admin/Staff/", o.token), 403, "spelling a route differently does not open it");
  assert.deepEqual(Object.keys(await ok("GET", "/admin/settings", o.token)), ["gstRates"]);
  assert.equal((await ok("GET", "/admin/dashboard", o.token)).totalSales, undefined);

  // The record.
  const last = async () => (await ok("GET", "/admin/log", admin)).items[0];
  const p = (await ok("GET", "/admin/products?q=tomato", o.token)).items[0];
  const edit = { categoryId: p.categoryId, name: p.name, description: p.description, unit: p.unit, mrp: p.mrp, price: 3900, stock: p.stock, imageUrl: p.imageUrl, isActive: p.isActive };
  await ok("PUT", `/admin/products/${p.id}`, o.token, edit);
  const l = await last();
  assert.deepEqual([l.username, l.action, l.target, JSON.parse(l.detail)], ["ravi", "PUT /products/:id", "Tomato", { price: [p.price, 3900] }]);
  await ok("PUT", `/admin/products/${p.id}`, o.token, edit);
  assert.equal((await last()).id, l.id, "saving without a change is not a change");
  assert.equal(await status("PUT", `/admin/products/${p.id}`, o.token, { ...edit, price: 99999999 }), 400);
  assert.equal((await last()).id, l.id, "a refused change is not recorded");
  assert.equal((await ok("GET", `/admin/log?status=${a.id}`, admin)).items.every((x: any) => x.username === "meena"), true);
  assert.ok(!JSON.stringify(await mod.db.many("SELECT * FROM admin_log")).match(/first-pass|own-pass|test-password|:[0-9a-f]{128}/), "no passwords in the record");
  await assert.rejects(mod.db.run("DELETE FROM admin_log"), /cannot be changed/);

  // Passwords and switching off.
  const second = await signIn("ravi", "own-pass-ravi");
  assert.equal((await call("POST", "/admin/password", second, { current: "wrong", password: "another-pass" })).body.error.code, "bad_password");
  await ok("POST", "/admin/password", second, { current: "own-pass-ravi", password: "another-pass" });
  assert.equal(await status("GET", "/admin/me", o.token), 401, "other devices are signed out");
  assert.equal(await status("GET", "/admin/me", second), 200);
  await ok("PUT", `/admin/staff/${o.id}`, admin, { name: "Ravi", role: "orders", isActive: false });
  assert.equal(await status("GET", "/admin/me", second), 401);
  assert.equal((await call("POST", "/admin/login", "", { username: "ravi", password: "another-pass" })).body.error.code, "bad_login");
  await ok("POST", `/admin/staff/${a.id}/password`, admin, { password: "reset-pass" });
  assert.equal(await status("GET", "/admin/me", a.token), 401);

  // There is always an owner.
  const mine = (await ok("GET", "/admin/me", admin)).id;
  assert.equal((await call("PUT", `/admin/staff/${mine}`, admin, { name: "x", role: "orders", isActive: true })).body.error.code, "yourself");
  assert.equal((await call("PUT", `/admin/staff/${mine}`, admin, { name: "x", role: "owner", isActive: false })).body.error.code, "yourself");
});

test("deleting an account removes the person, keeps the books, and never strands money or an order", async () => {
  const q = (sql: string, p: unknown[] = []) => mod.db.many(sql, p);
  const buyer = await login("9777777770"), me = (await ok("GET", "/me", buyer)).id;
  const home = (await ok("POST", "/addresses", buyer, { label: "Home", recipient: "Zubeida Q", phone: "9777777770", line1: "77 Secret Lane", landmark: "Blue gate", city: "Delhi", pincode: "110001" })).id;
  await mod.db.run("UPDATE products SET stock=50 WHERE id = ANY($1)", [[A, B]]);
  const del = (password = "pass-9777777770", token = buyer) => call("POST", "/me/delete", token, { password });
  assert.equal((await del("wrong")).body.error.code, "bad_password");

  const paid = (await order([{ productId: A, qty: 1 }], "upi", buyer, home)).body;
  await fetch(`${url}/orders/${paid.id}/payment`, { method: "POST", headers: { authorization: `Bearer ${buyer}` }, body: paymentForm("DEL123456789") });
  assert.equal((await del()).body.error.code, "open_orders");
  const payment = (await ok("GET", "/admin/payments?status=submitted", admin)).items[0];
  await ok("POST", `/admin/payments/${payment.id}/review`, admin, { approve: true });
  await deliver(paid.vendorOrders[0].id, owner);
  await ok("POST", `/admin/vendor-orders/${paid.vendorOrders[0].id}/refund`, admin, { reason: "Bad" });
  assert.equal((await del()).body.error.code, "refund_pending");
  await ok("POST", `/admin/refunds/${(await ok("GET", "/admin/refunds?status=pending", admin)).items.find((r: any) => r.phone === "9777777770").id}/resolve`, admin, { status: "processed", reference: "R1" });
  const second = (await order([{ productId: A, qty: 1 }], "cod", buyer, home)).body;
  await deliver(second.vendorOrders[0].id, owner);

  const books = () => q("SELECT (SELECT sum(amount) FROM vendor_ledger) v, (SELECT sum(amount) FROM platform_ledger) p, (SELECT count(*) FROM orders) o, (SELECT count(*) FROM invoices) i");
  const before = await books();
  assert.equal((await del()).status, 200);
  assert.deepEqual(await books(), before);
  assert.equal((await call("GET", "/me", buyer)).status, 401);
  assert.equal((await call("POST", "/auth/login", "", { login: "9777777770", password: "pass-9777777770" })).body.error.code, "bad_login");

  // The person is nowhere, except on the bills.
  const tables = (await q("SELECT table_name AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'")).map((t) => t.n).filter((n) => n !== "invoices" && n !== "files");
  for (const t of tables) assert.ok(!/Zubeida|Secret Lane|Blue gate|9777777770/.test(JSON.stringify(await q(`SELECT x::text AS row FROM "${t}" x`))), `${t} still knows the person`);
  assert.match(JSON.stringify(await q("SELECT data FROM invoices")), /Zubeida/);
  assert.equal((await call("GET", `/admin/payments/${payment.id}/screenshot`, admin)).status, 404);
  assert.equal((await ok("GET", `/admin/orders?q=${second.code}`, admin)).items[0].address.recipient, "Deleted customer");
  await ok("GET", "/vendor/orders?tab=done", owner);
  for (const what of ["block", "email", "delete"]) assert.equal((await call("POST", `/admin/customers/${me}/${what}`, admin, { blocked: false, email: "x@example.com" })).status, 404, what);
  const again = await login("9777777770"); // the number is free, and the new account starts empty
  assert.deepEqual((await ok("GET", "/orders", again)).items, []);

  // An order placed at the same moment either stops the deletion or is refused.
  const home2 = (await ok("POST", "/addresses", again, { label: "Home", recipient: "Zubeida Q", phone: "9777777770", line1: "77 Secret Lane", city: "Delhi", pincode: "110001" })).id;
  const [placed, gone] = await Promise.all([order([{ productId: A, qty: 1 }], "cod", again, home2), del("pass-9777777770", again)]);
  assert.notEqual(placed.status === 201, gone.status === 200);
});

test("deleting an account: web page with a code, shops, and bills that come later", async () => {
  const email = "u9555555555@example.com", person5 = await login("9555555555");
  assert.equal((await fetch(new URL(url).origin + "/delete-account")).status, 200);
  const { devCode } = await ok("POST", "/account/delete/code", "", { email });
  assert.equal((await call("POST", "/auth/password", "", { email, password: "new-password", code: devCode })).status, 400, "only good for deleting");
  await ok("POST", "/account/delete", "", { email, code: devCode });
  assert.equal((await call("GET", "/me", person5)).status, 401);
  assert.ok((await ok("POST", "/account/delete/code", "", { email: "nobody@example.com" })).ok, "does not say who has an account");

  // Shop: refused until the money is settled, then closed for good.
  assert.equal((await call("POST", "/me/delete", owner, { password: "pass-9000000001" })).body.error.code, "own_store");
  await mod.db.run("UPDATE vendor_orders SET status='delivered' WHERE vendor_id=$1 AND status NOT IN ('delivered','cancelled','refunded')", [shop2Id]);
  const b = await balance(shop2Id);
  assert.notEqual(b, 0);
  assert.equal((await call("POST", "/me/delete", shop2, { password: "pass-9000000002" })).body.error.code, "balance");
  await ok("POST", `/admin/vendors/${shop2Id}/settle`, admin, { amount: Math.abs(b), note: "Final" });
  await mod.db.run("DELETE FROM refunds WHERE status='pending'");
  await ok("POST", "/me/delete", shop2, { password: "pass-9000000002" });
  assert.deepEqual((await ok("GET", "/products?pincode=110001&q=chips")).items, []);
  assert.equal((await call("POST", `/admin/vendors/${shop2Id}/status`, admin, { status: "approved" })).body.error.code, "owner_deleted");

  // A bill that still lacks a tax detail keeps what it needs, until it can be made.
  const { deleteAccount, finishDeletions } = await import("../src/services/account.js");
  const late = await login("9666666666"), lateId = (await ok("GET", "/me", late)).id;
  const home = (await ok("POST", "/addresses", late, { label: "Home", recipient: "Late Bill", phone: "9666666666", line1: "5 Rd", city: "Delhi", pincode: "110001" })).id;
  const o = (await order([{ productId: A, qty: 1 }], "cod", late, home)).body;
  await deliver(o.vendorOrders[0].id, owner);
  const code = [..."0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((c) => `07ABCDE1234F1Z${c}`).find((await import("../src/lib/gst.js")).isGstin)!;
  await mod.db.run("DELETE FROM invoices WHERE vendor_order_id=$1", [o.vendorOrders[0].id]);
  await mod.db.run("UPDATE vendors SET gstin=$2 WHERE id=$1", [ownId, code]); // now the bill needs an HSN code, which the product lacks
  await mod.db.run("UPDATE products SET hsn='', gst_bps=NULL WHERE id=$1", [A]);
  await deleteAccount(lateId);
  const address = async () => (await mod.db.one("SELECT address FROM orders WHERE id=$1", [o.id]))!.address;
  assert.deepEqual([(await address()).recipient, (await address()).phone], ["Late Bill", ""]);
  await mod.db.run("UPDATE products SET hsn='0702', gst_bps=0 WHERE id=$1", [A]);
  await finishDeletions();
  assert.equal((await address()).recipient, "Deleted customer");
  assert.match(JSON.stringify((await mod.db.one("SELECT data FROM invoices WHERE vendor_order_id=$1 AND seller='shop'", [o.vendorOrders[0].id]))!.data), /Late Bill/);
});

test("legal pages: public, blanks are marked until filled in, and nothing typed becomes HTML", async () => {
  const site = new URL(url).origin, keys = ["privacy", "terms", "refunds", "delivery", "contact"];
  const get = async (k: string) => { const r = await fetch(`${site}/${k}`); assert.equal(r.status, 200, k); assert.match(r.headers.get("content-type")!, /html/); return r.text(); };
  const before = await get("privacy");
  assert.match(before, /Draft/); assert.match(before, /noindex/); assert.match(before, /<mark>\[Name of the complaints officer\]<\/mark>/);
  const empty = { supportEmail: "", grievanceName: "", grievanceRole: "", grievancePhone: "", grievanceEmail: "", reportProblemHours: null, refundDays: null, courtsCity: "" };
  assert.ok((await ok("PUT", "/admin/legal", admin, empty)).missing.includes("Support email"), "saving half of it is fine");
  assert.equal((await call("PUT", "/admin/legal", admin, { ...empty, grievanceEmail: "nope" })).status, 400);
  await mod.db.run("UPDATE settings SET business_name='A & <b>Sons</b>', business_address='1 Rd, Delhi', support_phone='9000000009', delivery_code_enabled=true, accept_cancel_minutes=45");
  const saved = await ok("PUT", "/admin/legal", admin, { supportEmail: "help@example.com", grievanceName: "<script>x</script>", grievanceRole: "Owner", grievancePhone: "9000000008", grievanceEmail: "officer@example.com", reportProblemHours: 24, refundDays: 1, courtsCity: "Delhi" });
  assert.deepEqual(saved.missing, []);
  for (const k of keys) {
    const html = await get(k);
    assert.doesNotMatch(html, /Draft|<mark>|noindex|<script|<b>Sons|undefined|null|\[object|<li>(false|)<\/li>/, k);
    for (const [, path] of html.matchAll(/(?:href|src)="(\/[^"]*)"/g)) assert.equal((await fetch(site + path)).status, 200, path);
  }
  assert.match(await get("contact"), /A &#38; &#60;b&#62;Sons/);
  const refunds = await get("refunds");
  assert.match(refunds, /within 24 hours of delivery/); assert.match(refunds, /within 1 working day after/); assert.match(refunds, /about 45 minutes/);
  assert.match(await get("delivery"), /4-digit code/);
  const l = (await ok("GET", "/admin/log", admin)).items[0];
  assert.equal(l.action, "PUT /legal"); assert.deepEqual(JSON.parse(l.detail).refundDays, [null, 1]);
});

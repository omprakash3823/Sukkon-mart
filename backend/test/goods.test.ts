import assert from "node:assert/strict";
import http, { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import pg from "pg";

// Buying price and profit, a limit per customer, and photos in the Excel file.
const base = process.env.TEST_DATABASE_SERVER ?? "postgres://sukoon:sukoon@127.0.0.1:5544";
Object.assign(process.env, {
  NODE_ENV: "test", DATABASE_URL: `${base}/sukoon_test_goods`, UPLOAD_DIR: "./uploads/test", ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "test-password",
  OWNER_PHONE: "9000000001", OWNER_EMAIL: "u9000000001@example.com", MAIL_FROM: "", SMTP_HOST: "", BREVO_API_KEY: "",
});
let server: Server, web: Server, root = "", links = "", hits = 0;
let mod: typeof import("../src/db.js"), photos: typeof import("../src/services/photos.js");
let admin = "", clerk = "", shop = "", shop2 = "", cust = "", cust2 = "", category = 0, n = 0;
const address: Record<string, number> = {};

async function call(method: string, p: string, token = "", body?: unknown) {
  const form = body instanceof FormData;
  const r = await fetch(`${root}/api/v1${p}`, { method, headers: { authorization: `Bearer ${token}`, ...(form ? {} : { "content-type": "application/json" }) }, body: form ? body : body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
}
async function ok(method: string, p: string, token = "", body?: unknown) {
  const r = await call(method, p, token, body);
  assert.ok(r.status < 300, `${method} ${p} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
async function join(phone: string) {
  const who = { name: `P${phone.slice(-1)} Kumar`, phone, email: `u${phone}@example.com`, password: `pass-${phone}` };
  const { devCode } = await ok("POST", "/auth/signup/code", "", who);
  return (await ok("POST", "/auth/signup", "", { ...who, code: devCode })).token as string;
}
const goods = (more = {}) => ({ categoryId: category, name: "Soap", unit: "100 g", mrp: 5000, price: 4000, stock: 100, ...more });
const quote = (token: string, productId: number, qty: number) => ok("POST", "/cart/quote", token, { pincode: "110001", items: [{ productId, qty }] });
async function order(token: string, productId: number, qty: number) {
  const q = await quote(token, productId, qty);
  return call("POST", "/orders", token, { addressId: address[token], items: [{ productId, qty }], paymentMethod: "cod", expectedTotal: q.total, idempotencyKey: `goods-key-${++n}` });
}

before(async () => {
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  await c.query("DROP DATABASE IF EXISTS sukoon_test_goods WITH (FORCE)");
  await c.query("CREATE DATABASE sukoon_test_goods");
  await c.end();
  mod = await import("../src/db.js");
  photos = await import("../src/services/photos.js");
  await (await import("../src/migrations.js")).runMigrations();
  server = (await import("../src/app.js")).createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  admin = (await ok("POST", "/admin/login", "", { username: "admin", password: "test-password" })).token;
  await ok("POST", "/admin/staff", admin, { username: "clerk", name: "Clerk", role: "orders", password: "first-pass" });
  const first = (await ok("POST", "/admin/login", "", { username: "clerk", password: "first-pass" })).token;
  await ok("POST", "/admin/password", first, { current: "first-pass", password: "second-pass" });
  clerk = first;
  await ok("POST", "/admin/areas", admin, { name: "CP", city: "Delhi", pincode: "110001", deliveryFee: 2000, freeAbove: null, minOrder: 100, etaMinutes: 15 });
  category = (await ok("POST", "/admin/categories", admin, { name: "Fashion" })).id;
  // My own store, and one of somebody else.
  const { devCode } = await ok("POST", "/auth/password/code", "", { email: "u9000000001@example.com" });
  shop = (await ok("POST", "/auth/password", "", { email: "u9000000001@example.com", code: devCode, password: "owner-pass" })).token;
  shop2 = await join("9000000003");
  const { vendor } = await ok("POST", "/vendor/register", shop2, { storeName: "Shop Two", ownerName: "S", address: "y", pincode: "110001", fssai: "12345678901234", gstEnrolment: "07TESTENROL0002" });
  await ok("POST", `/admin/vendors/${vendor.id}/status`, admin, { status: "approved" });
  cust = await join("9111111111"); cust2 = await join("9222222222");
  for (const t of [cust, cust2]) address[t] = (await ok("POST", "/addresses", t, { label: "Home", recipient: "C", phone: "9111111111", line1: "1 St", city: "Delhi", pincode: "110001", lat: 28.63, lng: 77.22 })).id;
  web = http.createServer((req, res) => {
    hits++;
    if (req.url === "/moved") return void res.writeHead(302, { location: "/a.png" }).end();
    if (req.url === "/page") return void res.end("<html>not a photo</html>");
    if (req.url === "/gone") return void res.writeHead(404).end();
    if (req.url === "/huge") return void res.end(Buffer.alloc(6 * 1024 * 1024));
    res.end(PNG);
  }).listen(0, "127.0.0.1");
  await new Promise((r) => web.once("listening", r));
  links = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
});
after(async () => { server?.close(); web?.close(); await mod.pool.end(); });
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("picture one")]);

test("buying price: saved, private, and the profit after a sale", async () => {
  const id = (await ok("POST", "/vendor/products", shop, goods({ costPrice: 3000 }))).id, unknown = (await ok("POST", "/vendor/products", shop, goods({ name: "Brush" }))).id;
  const theirs = (await ok("POST", "/vendor/products", shop2, goods({ name: "Comb", costPrice: 1234 }))).id;
  assert.equal((await ok("PUT", `/vendor/products/${id}`, shop, goods())).costPrice, 3000, "an older app does not send it");
  for (const p of [`/products/${id}`, "/products?pincode=110001", "/home?pincode=110001"]) assert.ok(!/costPrice|cost_price|photoSource/.test(JSON.stringify(await ok("GET", p))), p);
  assert.ok(!JSON.stringify(await quote(cust, id, 1)).includes("costPrice"));

  const seen = async (token: string) => Object.fromEntries((await ok("GET", "/admin/products", token)).items.map((p: any) => [p.id, p.costPrice]));
  assert.deepEqual(await seen(admin), { [id]: 3000, [unknown]: null, [theirs]: undefined }, "another shop's buying price is its own business");
  assert.deepEqual(await seen(clerk), { [id]: undefined, [unknown]: undefined, [theirs]: undefined });
  await ok("PUT", `/admin/products/${id}`, clerk, goods({ costPrice: 1 })); await ok("PUT", `/admin/products/${theirs}`, admin, goods({ name: "Comb", costPrice: 1 }));
  assert.deepEqual((await mod.db.many("SELECT cost_price FROM products ORDER BY id")).map((p) => p.costPrice), [3000, null, 1234]);

  const sold: number[] = [];
  for (const [p, qty] of [[id, 3], [unknown, 1], [theirs, 1]] as const) {
    const o = await order(cust, p, qty);
    assert.equal(o.status, 201, JSON.stringify(o.body));
    assert.ok(!JSON.stringify(o.body).includes("costPrice"));
    sold.push(o.body.vendorOrders[0].id);
    for (const status of ["accepted", "packed", "out_for_delivery", "delivered"]) await ok("POST", `/admin/vendor-orders/${sold.at(-1)}/status`, admin, { status });
  }
  assert.ok(!JSON.stringify(await ok("GET", "/admin/orders", admin)).includes("costPrice"));
  await ok("PUT", `/admin/products/${id}`, admin, goods({ costPrice: 3500 })); // paid more later: the old sale stays as it was
  let r = await ok("GET", "/admin/profit?days=7", admin);
  assert.deepEqual([r.sales, r.cost, r.profit, r.unknownSales, r.missing], [12000, 9000, 3000, 4000, 1]);
  assert.deepEqual(r.items.map((i: any) => [i.productId, i.qty, i.profit]), [[id, 3, 3000], [unknown, 1, null]]);
  const item = (await mod.db.one("SELECT id FROM order_items WHERE vendor_order_id=$1", [sold[0]]))!.id;
  await mod.db.run("UPDATE order_items SET refunded_qty=1 WHERE id=$1", [item]);
  r = await ok("GET", "/admin/profit", admin);
  assert.deepEqual([r.sales, r.profit], [8000, 2000], "without what was refunded");
  assert.equal((await call("GET", "/admin/profit", clerk)).status, 403);
  assert.equal((await ok("PUT", `/admin/products/${id}`, admin, goods({ costPrice: null }))).costPrice, null, "can be emptied");
});

test("a limit per customer and day", async () => {
  const id = (await ok("POST", "/vendor/products", shop, goods({ name: "Offer oil", maxPerCustomer: 2 }))).id;
  assert.equal((await ok("GET", `/products/${id}`)).maxPerCustomer, 2);
  assert.equal((await call("POST", "/cart/quote", "", { pincode: "110001", items: [{ productId: id, qty: 3 }] })).body.items[0].problem, "Only 2 per customer a day", "also before logging in");
  assert.equal((await order(cust, id, 3)).status, 409);
  const first = await order(cust, id, 1);
  assert.equal(first.status, 201);
  assert.equal((await quote(cust, id, 2)).items[0].problem, "Only 2 per customer a day, you already ordered 1");
  const both = await Promise.all([order(cust, id, 1), order(cust, id, 1)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409], "two orders at the same moment");
  assert.equal((await order(cust2, id, 2)).status, 201, "someone else has their own limit");
  await ok("POST", `/orders/${first.body.id}/cancel`, cust, {});
  assert.equal((await quote(cust, id, 1)).items[0].problem, null, "a cancelled order gives it back");
  await mod.db.run("UPDATE orders SET created_at = created_at - interval '1 day'");
  assert.equal((await quote(cust, id, 2)).items[0].problem, null, "a new day");
  assert.equal((await call("PUT", `/vendor/products/${id}`, shop, goods({ maxPerCustomer: 0 }))).status, 400);
  assert.equal((await ok("PUT", `/vendor/products/${id}`, shop, goods({ name: "Offer oil" }))).maxPerCustomer, 2, "an older app keeps it");
  assert.equal((await ok("PUT", `/vendor/products/${id}`, shop, goods({ name: "Offer oil", maxPerCustomer: null }))).maxPerCustomer, null);
});

/** A zip whose files are not packed. */
function zip(files: Record<string, string | Buffer>): Buffer {
  const locals: Buffer[] = [], dirs: Buffer[] = [];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content as any), title = Buffer.from(name), local = Buffer.alloc(30), dir = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(title.length, 26);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt32LE(data.length, 20); dir.writeUInt16LE(title.length, 28); dir.writeUInt32LE(at, 42);
    locals.push(local, title, data); dirs.push(dir, title); at += 30 + title.length + data.length;
  }
  const end = Buffer.alloc(22), size = Buffer.concat(dirs).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(dirs.length / 2, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, ...dirs, end]);
}
const upload = async (file: Buffer | string, check = false) => {
  const form = new FormData();
  form.set("file", new Blob([file as any]), "p.xlsx");
  return ok("POST", `/vendor/products/import${check ? "?check=true" : ""}`, shop, form);
};
const mine = async (name: string) => (await ok("GET", "/vendor/products", shop)).find((p: any) => p.name === name);
const bytes = async (url: string) => Buffer.from(await (await fetch(root + url)).arrayBuffer());

test("photos in the Excel file: pictures over and in cells", async () => {
  const cell = (ref: string, v: string) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
  const row = (r: number, values: string[], more = "") => `<row r="${r}">${values.map((v, i) => cell(String.fromCharCode(65 + i) + r, v)).join("")}${more}</row>`;
  const rel = (id: string, target: string) => `<Relationships><Relationship Id="${id}" Type="t" Target="${target}"/></Relationships>`;
  const two = Buffer.concat([PNG, Buffer.from("two")]);
  const file = zip({
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${row(1, ["Name", "Category", "Size", "MRP", "Price", "Stock", "Rate", "Limit", "Photo"])}
      ${row(2, ["Jam", "Fashion", "1", "50", "40", "9", "30.50", "3"])}${row(5, ["Tea", "Fashion", "1", "50", "40", "9", "", ""], '<c r="I5" t="e" vm="1"><v>#VALUE!</v></c>')}</sheetData><drawing r:id="rId1"/></worksheet>`,
    "xl/worksheets/_rels/sheet1.xml.rels": rel("rId1", "../drawings/drawing1.xml"),
    "xl/drawings/drawing1.xml": `<xdr:wsDr><xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>8</xdr:col><xdr:row>1</xdr:row></xdr:from><xdr:to><xdr:row>2</xdr:row></xdr:to><xdr:pic><a:blip r:embed="rId1"/></xdr:pic></xdr:twoCellAnchor></xdr:wsDr>`,
    "xl/drawings/_rels/drawing1.xml.rels": rel("rId1", "../media/image1.png"), "xl/media/image1.png": PNG, "xl/media/image2.png": two,
    "xl/metadata.xml": `<metadata><futureMetadata name="XLRICHVALUE" count="1"><bk><extLst><ext><xlrd:rvb i="0"/></ext></extLst></bk></futureMetadata><valueMetadata count="1"><bk><rc t="1" v="0"/></bk></valueMetadata></metadata>`,
    "xl/richData/rdrichvalue.xml": `<rvData count="1"><rv s="0"><v>0</v><v>5</v></rv></rvData>`, "xl/richData/richValueRel.xml": `<richValueRels><rel r:id="rId1"/></richValueRels>`,
    "xl/richData/_rels/richValueRel.xml.rels": rel("rId1", "../media/image2.png"),
  });
  const look = await upload(file, true);
  assert.deepEqual([look.added, look.photos, look.problems], [2, 2, []]);
  assert.equal((await upload(file)).photos, 2);
  const jam = await mine("Jam"), tea = await mine("Tea");
  assert.deepEqual([jam.costPrice, jam.maxPerCustomer, tea.costPrice, tea.maxPerCustomer], [3050, 3, null, null]);
  assert.deepEqual(await bytes(jam.imageUrl), PNG); assert.deepEqual(await bytes(tea.imageUrl), two);
  assert.equal((await upload(file)).photos, 0, "the same file again");
  assert.equal((await mine("Jam")).imageUrl, jam.imageUrl);
});

test("photos in the Excel file: links", async () => {
  const csv = (rows: string[]) => `Name,Category,Size,MRP,Price,Stock,Limit,Photo\n${rows.join("\n")}`;
  const file = csv([`Rice,Fashion,1 kg,90,80,5,2,${links}/moved`, `Rice,Fashion,5 kg,450,400,5,,`, `Dal,Fashion,1,90,80,5,,${links}/page`, `Oil,Fashion,1,90,80,5,,${links}/gone`, `Ghee,Fashion,1,90,80,5,,${links}/huge`, "Salt,Fashion,1,90,80,5,,salt.jpg"]);
  await upload(file); await photos.photosDone();
  assert.equal(hits, 0, "a link into our own network is never opened");
  assert.equal((await mine("Rice")).imageUrl, null);
  for (const ip of ["10.1.1.1", "127.0.0.1", "169.254.169.254", "192.168.1.1", "172.20.0.1", "100.64.0.1", "0.0.0.0", "::1", "::ffff:127.0.0.1", "fd00::1", "fe80::1", "2002:7f00:1::", "nonsense"]) assert.equal(photos.guard.isPublic(ip), false, ip);
  for (const ip of ["8.8.8.8", "142.250.1.1", "2404:6800::1"]) assert.equal(photos.guard.isPublic(ip), true, ip);
  assert.equal(photos.photoLink("https://drive.google.com/file/d/AbC-1_2/view?usp=sharing"), "https://drive.google.com/uc?export=download&id=AbC-1_2");
  for (const bad of ["file:///etc/passwd", "salt.jpg", "https://a:b@example.com/x.png"]) assert.equal(photos.photoLink(bad), null);

  photos.guard.isPublic = () => true; photos.guard.ports = [new URL(links).port];
  const r = await upload(file);
  assert.deepEqual([r.changed, r.photos, r.problems.map((p: any) => p.row)], [5, 4, [7]]);
  await photos.photosDone();
  const rice = (await ok("GET", "/vendor/products", shop)).filter((p: any) => p.name === "Rice");
  assert.deepEqual(await bytes(rice[0].imageUrl), PNG);
  assert.equal(rice[1].imageUrl, rice[0].imageUrl, "a size without a photo takes the other one");
  assert.deepEqual([(await mine("Dal")).imageUrl, (await mine("Oil")).imageUrl, (await mine("Ghee")).imageUrl], [null, null, null]);
  const { body } = (await mod.db.one("SELECT body FROM notifications WHERE tag='photos' ORDER BY id DESC LIMIT 1"))!;
  assert.match(body, /^1 added, 3 did not work: /);
  const before = hits;
  assert.equal((await upload(csv([`Rice,Fashion,1 kg,90,80,5,0,${links}/moved`]))).photos, 0);
  await photos.photosDone();
  assert.equal(hits, before, "a photo that is there is not fetched again");
  assert.equal((await mine("Rice")).maxPerCustomer, null, "0 takes the limit away");
});

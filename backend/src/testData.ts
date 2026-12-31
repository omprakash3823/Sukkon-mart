// Test shops, delivery people and customers in Muzaffarpur, to try the app with. Everything it adds is marked TEST and can be taken away again.
//   DATABASE_URL=... npm run test:data -- plan | add <item list> <file for the logins> | remove
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { config } from "./config.js";
import { db, pool, tx, type Db } from "./db.js";
import { hashPassword } from "./services/auth.js";

const MAIL = "@sukoon-test.example"; // .example can never be a real address; it also marks what belongs to this script
const STOCK = 10, REACH_KM = 10;
/** Roughly where these places are: correct them under Vendors before anything real. */
const PLACES: [string, string, number, number][] = [
  ["Motijheel", "842001", 26.1215, 85.376], ["Kalyani Chowk", "842001", 26.123, 85.388], ["Juran Chapra", "842001", 26.129, 85.38], ["Aghoria Bazar", "842002", 26.11, 85.383], ["Mithanpura", "842002", 26.108, 85.395],
  ["Bhagwanpur Chowk", "842001", 26.118, 85.356], ["Brahmpura", "842003", 26.133, 85.37], ["Ahiyapur", "842004", 26.148, 85.39], ["Zero Mile", "842004", 26.15, 85.405], ["Ramdayalu Nagar", "842002", 26.092, 85.368],
];
const CATEGORY: [string, string][] = [
  ["BAKERY", "Bakery"], ["BISCUIT", "Bakery"], ["CULINARY", "Snacks & Munchies"], ["MIXTURE", "Snacks & Munchies"], ["CHOCOLATE", "Sweets & Chocolates"], ["OTC", "Sweets & Chocolates"], ["LAUNDRY", "Home & Cleaning"], ["HOME AND KITCHEN", "Home & Cleaning"],
  ["HAIR", "Personal Care"], ["BABY", "Personal Care"], ["BODY", "Personal Care"], ["ORAL", "Personal Care"], ["FEM", "Personal Care"], ["DRY FOODS", "Snacks & Munchies"],
];

type Item = { category: string; name: string; unit: string; cost: number; mrp: number; price: number };
function readItems(file: string) {
  const items: Item[] = [], skipped: string[] = [], lines = readFileSync(file, "utf8").split(/\r?\n/);
  let category = "";
  for (const [i, line] of lines.entries()) {
    if (line.trim() && lines[i + 1]?.startsWith("----") && !/^\s*No\./.test(line)) category = CATEGORY.find(([k]) => line.startsWith(k))?.[1] ?? "";
    if (!/^\s*\d+\.\s/.test(line)) continue;
    const m = /^\s*\d+\.\s+(.+?)\s{2,}(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)$/.exec(line.replaceAll("[?]", "").trimEnd());
    if (!m || !category) { skipped.push(line.trim().replace(/\s{2,}/g, "  ")); continue; }
    // The size becomes the unit, but a set of several things keeps its whole name.
    const full = m[1]!.trim(), found = /\s((?:\d+U x )?\d+(?:\.\d+)?\s?(?:kg|g|ml|L|U|mm)(?:\s?\+\s?\d+(?:\.\d+)?\s?(?:kg|g|ml)?)?)$/.exec(full), size = found && !/\d(?:U|kg|g|ml|L)\b/.test(full.slice(0, found.index)) ? found : null, cost = Math.round(Number(m[2]) * 100), mrp = Math.round(Number(m[3]) * 100);
    const price = Math.min(mrp, Math.round((cost + mrp) / 200) * 100); // halfway, in whole rupees
    items.push({ category, name: size ? full.slice(0, size.index).trim() : full, unit: size?.[1] ?? "1 pack", cost, mrp, price });
  }
  return { items, skipped };
}

const count = async (t: Db = db) => (await t.one(`SELECT (SELECT count(*) FROM vendors) AS shops, (SELECT count(*) FROM products WHERE NOT is_deleted) AS products, (SELECT count(*) FROM riders) AS riders, (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM orders) AS orders`))!;
const ours = `SELECT id FROM users WHERE email LIKE '%${MAIL}'`;

async function add(list: string, out: string) {
  if (existsSync(out)) throw new Error(`${out} exists already. Move it away first, so that no logins are lost.`);
  if (await db.one(`${ours} LIMIT 1`)) throw new Error("The test data is there already. Remove it first.");
  const { items, skipped } = readItems(list), logins: string[] = [];
  await tx(async (t) => {
    const ids = new Map((await t.many("SELECT id, name FROM categories")).map((c) => [c.name as string, c.id as number]));
    const absent = [...new Set(items.map((i) => i.category))].filter((c) => !ids.has(c));
    if (absent.length) throw new Error(`These categories do not exist: ${absent.join(", ")}`);
    const person = async (kind: string, title: string, n: number, base: number) => {
      const phone = String(6000000000 + base + n), password = randomBytes(6).toString("base64url"), name = `TEST ${title} ${n}`;
      const row = (await t.one("INSERT INTO users (phone, name, email, email_verified_at, password_hash) VALUES ($1,$2,$3,now(),$4) RETURNING id", [phone, name, `${kind}${n}${MAIL}`, hashPassword(password)]))!;
      return { id: row.id as number, name, phone, line: `${phone}  ${password}` };
    };
    logins.push("SHOPS (Vendor login)");
    for (const [i, [place, pincode, lat, lng]] of PLACES.entries()) {
      const owner = await person("shop", "Shop owner", i + 1, 100);
      // Without GST and FSSAI numbers: these are not real shops, and made-up numbers would be shown to customers.
      const shop = (await t.one(`INSERT INTO vendors (owner_user_id, store_name, owner_name, address, pincode, lat, lng, status, commission_bps, delivery_km) VALUES ($1,$2,$3,$4,$5,$6,$7,'approved',0,$8) RETURNING id`,
        [owner.id, `TEST Sukoon Mart ${place}`, owner.name, `TEST, ${place}, Muzaffarpur`, pincode, lat, lng, REACH_KM]))!;
      const col = <K extends keyof Item>(k: K) => items.map((x) => x[k]);
      await t.run(`INSERT INTO products (vendor_id, category_id, name, unit, mrp, price, cost_price, stock) SELECT $1, * , ${STOCK} FROM unnest($2::int[], $3::text[], $4::text[], $5::int[], $6::int[], $7::int[])`,
        [shop.id, items.map((x) => ids.get(x.category)!), col("name"), col("unit"), col("mrp"), col("price"), col("cost")]);
      logins.push(`${owner.line}  ${place}`);
    }
    logins.push("", "DELIVERY PEOPLE (customer login, then My deliveries)");
    for (let n = 1; n <= 10; n++) {
      const p = await person("rider", "Delivery", n, 200);
      await t.run("INSERT INTO riders (user_id, name) VALUES ($1,$2)", [p.id, p.name]); // for Sukoon Mart, so for every shop
      logins.push(`${p.line}  ${p.name}`);
    }
    logins.push("", "CUSTOMERS");
    for (const [i, [place, pincode, lat, lng]] of PLACES.entries()) {
      const p = await person("customer", "Customer", i + 1, 300);
      await t.run("INSERT INTO addresses (user_id, label, recipient, phone, line1, city, pincode, lat, lng) VALUES ($1,'Home',$2,$3,$4,'Muzaffarpur',$5,$6,$7)", [p.id, p.name, p.phone, `TEST house, ${place}`, pincode, lat + 0.002, lng + 0.002]);
      logins.push(`${p.line}  ${place}`);
    }
    writeFileSync(out, `Sukoon Mart test logins: mobile, password\n\n${logins.join("\n")}\n`, { mode: 0o600, flag: "wx" }); // before the commit: without it the logins would be lost
  });
  console.log(`${items.length} items in each of ${PLACES.length} shops, ${STOCK} pieces each. Logins: ${out}`);
  console.log(`Left out, because the rate or MRP cannot be read (${skipped.length}):\n  ${skipped.join("\n  ")}`);
}

/** Orders and what hangs on them stay in the books; a shop or person with orders is closed instead of deleted. */
async function remove() {
  await tx(async (t) => {
    const attempt = async (table: string, id: number, instead: string) => {
      await t.run("SAVEPOINT one");
      try { await t.run(`DELETE FROM ${table} WHERE id=$1`, [id]); await t.run("RELEASE SAVEPOINT one"); return 1; }
      catch (e) { if ((e as { code?: string }).code !== "23503") throw e; await t.run("ROLLBACK TO SAVEPOINT one"); await t.run(instead, [id]); return 0; }
    };
    const list = async (sql: string) => (await t.many(sql)).map((r) => r.id as number), done: Record<string, string> = {};
    await t.run(`DELETE FROM notifications WHERE user_id IN (${ours})`);
    for (const [table, sql, instead] of [
      ["products", `SELECT id FROM products WHERE vendor_id IN (SELECT id FROM vendors WHERE owner_user_id IN (${ours})) ORDER BY id DESC`, "UPDATE products SET is_deleted=true WHERE id=$1"],
      ["riders", `SELECT id FROM riders WHERE user_id IN (${ours})`, "UPDATE riders SET is_active=false WHERE id=$1"],
      ["vendors", `SELECT id FROM vendors WHERE owner_user_id IN (${ours})`, "UPDATE vendors SET status='suspended', status_note='Test shop' WHERE id=$1"],
      ["users", ours, "UPDATE users SET is_blocked=true WHERE id=$1"],
    ] as const) {
      const all = await list(sql);
      let gone = 0;
      for (const id of all) gone += await attempt(table, id, instead);
      done[table] = `${gone} deleted${all.length - gone ? `, ${all.length - gone} closed because of orders` : ""}`;
    }
    console.log(done);
  });
}

const [what, list, out] = process.argv.slice(2);
try {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL");
  console.log(`Database: ${new URL(config.databaseUrl).host}`, "before:", await count());
  if (what === "add" && list && out) await add(list, out);
  else if (what === "remove") await remove();
  else if (what !== "plan") throw new Error("Say plan, add <item list> <logins file> or remove");
  if (what === "plan" && list) { const { items, skipped } = readItems(list); console.log(items.length, "items,", skipped.length, "left out"); console.table(items); }
  if (what !== "plan") console.log("after:", await count());
} catch (e) { console.error((e as Error).message); process.exitCode = 1; }
await pool.end();

// Demo catalogue for trying the app: two shops, three delivery areas. Safe to run twice. Do not run on your live database.
import { config } from "./config.js";
import { db, pool, tx } from "./db.js";
import { runMigrations } from "./migrations.js";
import { hashPassword } from "./services/auth.js";

if (config.isProd) throw new Error("Demo data is not allowed in production");
await runMigrations();

const categories: [string, string][] = [
  ["Vegetables & Fruits", "cat_veg"], ["Dairy & Eggs", "cat_dairy"], ["Bakery", "cat_bakery"], ["Snacks & Munchies", "cat_snacks"],
  ["Cold Drinks & Juices", "cat_drinks"], ["Atta, Rice & Dal", "cat_staples"], ["Tea & Coffee", "cat_tea"],
  ["Sweets & Chocolates", "cat_sweet"], ["Personal Care", "cat_care"], ["Home & Cleaning", "cat_home"],
];
// shop, category, name, unit, mrp ₹, price ₹, stock, image
const products: ["own" | "kirana", number, string, string, number, number, number, string][] = [
  ["own", 0, "Tomato", "500 g", 30, 22, 80, "tomato"], ["own", 0, "Potato", "1 kg", 40, 32, 120, "potato"],
  ["own", 0, "Onion", "1 kg", 50, 38, 100, "onion"], ["own", 0, "Banana Robusta", "6 pcs", 48, 40, 60, "banana"],
  ["own", 0, "Apple Shimla", "4 pcs (500-600 g)", 160, 129, 35, "apple"], ["own", 0, "Carrot", "500 g", 35, 28, 4, "carrot"],
  ["own", 1, "Toned Milk", "500 ml", 28, 28, 90, "milk"], ["own", 1, "Farm Eggs", "6 pcs", 60, 52, 45, "eggs"],
  ["own", 1, "Salted Butter", "100 g", 62, 58, 40, "butter"], ["own", 1, "Cheese Slices", "200 g", 150, 129, 25, "cheese"],
  ["own", 2, "Whole Wheat Bread", "400 g", 55, 48, 30, "bread"], ["own", 5, "Basmati Rice", "1 kg", 180, 145, 50, "rice"],
  ["own", 5, "Iodised Salt", "1 kg", 28, 25, 100, "salt"], ["own", 6, "Assam Tea", "250 g", 160, 139, 40, "tea"],
  ["own", 9, "Dish Scrub Sponge", "3 pcs", 60, 45, 60, "sponge"],
  ["kirana", 3, "Classic Salted Chips", "90 g", 50, 42, 70, "chips"], ["kirana", 3, "Butter Popcorn", "150 g", 99, 75, 30, "popcorn"],
  ["kirana", 2, "Choco Chip Cookies", "200 g", 90, 69, 45, "cookies"], ["kirana", 4, "Cola", "750 ml", 45, 40, 80, "cola"],
  ["kirana", 4, "Mixed Fruit Juice", "1 L", 130, 99, 40, "juice"], ["kirana", 7, "Milk Chocolate Bar", "110 g", 110, 95, 50, "chocolate"],
  ["kirana", 7, "Wild Honey", "250 g", 199, 159, 20, "honey"], ["kirana", 6, "Filter Coffee", "200 g", 240, 199, 25, "coffee"],
  ["kirana", 8, "Bathing Soap", "4 x 100 g", 180, 149, 60, "soap"], ["kirana", 8, "Toothbrush", "2 pcs", 80, 60, 0, "toothbrush"],
  ["kirana", 0, "Fresh Spinach", "250 g", 25, 20, 30, "spinach"],
];

if (await db.one("SELECT 1 FROM products")) {
  console.log("Products already exist, so demo data was not added.");
} else {
  await tx(async (t) => {
    const catIds: number[] = [];
    for (const [i, [name, img]] of categories.entries())
      catIds.push((await t.one(`INSERT INTO categories (name, image_url, sort_order) VALUES ($1,$2,$3) ON CONFLICT (name) DO UPDATE SET name=excluded.name RETURNING id`, [name, `/seed/${img}.png`, i]))!.id);
    await t.run(`INSERT INTO delivery_areas (name, city, pincode, delivery_fee, free_above, min_order, eta_minutes) VALUES
      ('Connaught Place','New Delhi','110001',2500,19900,4900,15), ('Lajpat Nagar','New Delhi','110024',2500,29900,9900,20),
      ('Sector 18','Noida','201301',3000,29900,9900,25) ON CONFLICT DO NOTHING`);
    const user = await t.one(`INSERT INTO users (phone, name, email, email_verified_at, password_hash) VALUES ('9000000002','Demo Vendor','vendor@example.com',now(),$1)
      ON CONFLICT (phone) DO UPDATE SET email=excluded.email, email_verified_at=now(), password_hash=excluded.password_hash RETURNING id`, [hashPassword("demo-vendor")]);
    const kirana = await t.one(`INSERT INTO vendors (owner_user_id, store_name, owner_name, address, pincode, status)
      VALUES ($1,'Demo Kirana','Demo Vendor','12 Main Market','110001','approved') RETURNING id`, [user!.id]);
    const own = await t.one("SELECT id FROM vendors WHERE is_platform_store");
    await t.run("INSERT INTO vendor_areas SELECT $1, id FROM delivery_areas ON CONFLICT DO NOTHING", [own!.id]);
    await t.run("INSERT INTO vendor_areas SELECT $1, id FROM delivery_areas WHERE pincode='110001'", [kirana!.id]);
    for (const [shop, c, name, unit, mrp, price, stock, img] of products)
      await t.run(`INSERT INTO products (vendor_id, category_id, name, unit, mrp, price, stock, image_url, description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [shop === "own" ? own!.id : kirana!.id, catIds[c], name, unit, mrp * 100, price * 100, stock, `/seed/${img}.png`, `${name}, ${unit}. Demo product.`]);
  });
  console.log("Demo data added. Pincode 110001 has both shops. Demo vendor login: 9000000002, password demo-vendor");
}
await pool.end();

import { db, type Db } from "../db.js";
import { shopsFor, type Point } from "./range.js";

export const PRODUCT_COLUMNS = `p.id, p.name, p.description, p.unit, p.mrp, p.price, p.stock, p.image_url,
  p.category_id, p.vendor_id, v.store_name AS vendor_name, v.is_open AS vendor_open`;
const PRODUCT_FROM = `products p JOIN vendors v ON v.id = p.vendor_id JOIN categories c ON c.id = p.category_id`;

/** The single definition of "a customer can see this product", given the shops that deliver to them (see range.ts). */
const visible = (shopsParam: string) => `v.id = ANY(${shopsParam}::int[]) AND v.status = 'approved' AND p.is_active AND NOT p.is_blocked AND NOT p.is_deleted AND c.is_active`;

export const findArea = (pincode: string, t: Db = db) =>
  t.one("SELECT * FROM delivery_areas WHERE pincode=$1 AND is_active", [pincode]);

export const productsByIds = (ids: number[], shops: number[], t: Db = db) =>
  t.many(`SELECT ${PRODUCT_COLUMNS} FROM ${PRODUCT_FROM} WHERE p.id = ANY($2) AND ${visible("$1")}`, [shops, ids]);

export const PAGE_SIZE = 30;
export async function searchProducts(o: { pincode: string; point: Point | null; categoryId?: number; vendorId?: number; q?: string; page: number }) {
  const like = o.q ? `%${o.q.replace(/[\\%_]/g, "\\$&")}%` : null;
  const shops = await shopsFor(await findArea(o.pincode), o.point);
  const items = await db.many(
    `SELECT ${PRODUCT_COLUMNS} FROM ${PRODUCT_FROM}
     WHERE ${visible("$1")} AND ($2::int IS NULL OR p.category_id = $2) AND ($3::int IS NULL OR p.vendor_id = $3)
       AND ($4::text IS NULL OR p.name ILIKE $4 OR c.name ILIKE $4 OR v.store_name ILIKE $4)
     ORDER BY (p.stock > 0 AND v.is_open) DESC, ($4::text IS NOT NULL AND p.name ILIKE $4) DESC, p.name, p.id
     LIMIT ${PAGE_SIZE + 1} OFFSET $5`,
    [shops, o.categoryId ?? null, o.vendorId ?? null, like, (o.page - 1) * PAGE_SIZE],
  );
  return { items: items.slice(0, PAGE_SIZE), hasMore: items.length > PAGE_SIZE };
}

export async function home(pincode: string, point: Point | null) {
  const area = await findArea(pincode), shops = await shopsFor(area, point);
  const [categories, deals, top] = await Promise.all([
    db.many("SELECT id, name, image_url FROM categories WHERE is_active ORDER BY sort_order, name"),
    db.many(`SELECT ${PRODUCT_COLUMNS} FROM ${PRODUCT_FROM} WHERE ${visible("$1")} AND p.price < p.mrp AND p.stock > 0 AND v.is_open
      ORDER BY (p.mrp - p.price)::float / p.mrp DESC, p.id LIMIT 10`, [shops]),
    db.many(`SELECT * FROM (SELECT ${PRODUCT_COLUMNS}, row_number() OVER
      (PARTITION BY p.category_id ORDER BY (p.stock > 0 AND v.is_open) DESC, p.id) AS rn FROM ${PRODUCT_FROM} WHERE ${visible("$1")}) x WHERE rn <= 8 ORDER BY rn`, [shops]),
  ]);
  const sections = categories
    .map((category) => ({ category, products: top.filter((p) => p.categoryId === category.id) }))
    .filter((s) => s.products.length > 0);
  return { area: area ?? null, categories, deals, sections };
}

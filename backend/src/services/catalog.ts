import { db, type Db } from "../db.js";
import { serve, type Point } from "./range.js";

export const PRODUCT_COLUMNS = `p.id, p.name, p.description, p.unit, p.mrp, p.price, p.stock, p.image_url,
  p.category_id, p.vendor_id, v.store_name AS vendor_name, shop_open(v) AS vendor_open,
  CASE WHEN v.is_open AND NOT shop_open(v) THEN to_char(date '2000-01-01' + v.open_time, 'FMHH12:MI AM') END AS opens_at`;
/** What the law wants a buyer to see before buying. Only on a product's own page. */
export const PRODUCT_DETAILS = `p.manufacturer, p.origin_country, p.shelf_life, p.food_type, to_char(p.expires_on, 'YYYY-MM-DD') AS expires_on,
  c.name AS category_name, c.is_food, CASE WHEN c.is_food THEN v.fssai ELSE '' END AS fssai`;
/** Nobody can buy food after its use-by date, also when the shop forgets to take it off. */
export const NOT_EXPIRED = "(p.expires_on IS NULL OR p.expires_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date)";
const PRODUCT_FROM = `products p JOIN vendors v ON v.id = p.vendor_id JOIN categories c ON c.id = p.category_id`;

/** The single definition of "a customer can see this product", given the shops that deliver to them (see range.ts). */
const visible = (shopsParam: string) => `v.id = ANY(${shopsParam}::int[]) AND v.status = 'approved' AND p.is_active AND NOT p.is_blocked AND NOT p.is_deleted AND c.is_active AND ${NOT_EXPIRED}`;

export const productsByIds = (ids: number[], shops: number[], t: Db = db) =>
  t.many(`SELECT ${PRODUCT_COLUMNS} FROM ${PRODUCT_FROM} WHERE p.id = ANY($2) AND ${visible("$1")}`, [shops, ids]);

export const PAGE_SIZE = 30;
export async function searchProducts(o: { pincode: string; point: Point | null; categoryId?: number; vendorId?: number; q?: string; page: number }) {
  const like = o.q ? `%${o.q.replace(/[\\%_]/g, "\\$&")}%` : null;
  const { shops } = await serve(o.pincode, o.point);
  const items = await db.many(
    `SELECT ${PRODUCT_COLUMNS} FROM ${PRODUCT_FROM}
     WHERE ${visible("$1")} AND ($2::int IS NULL OR p.category_id = $2) AND ($3::int IS NULL OR p.vendor_id = $3)
       AND ($4::text IS NULL OR p.name ILIKE $4 OR c.name ILIKE $4 OR v.store_name ILIKE $4)
     ORDER BY (p.stock > 0 AND shop_open(v)) DESC, ($4::text IS NOT NULL AND p.name ILIKE $4) DESC, p.name, p.id
     LIMIT ${PAGE_SIZE + 1} OFFSET $5`,
    [shops, o.categoryId ?? null, o.vendorId ?? null, like, (o.page - 1) * PAGE_SIZE],
  );
  return { items: items.slice(0, PAGE_SIZE), hasMore: items.length > PAGE_SIZE };
}

export async function home(pincode: string, point: Point | null) {
  const { area, shops } = await serve(pincode, point);
  const [categories, deals, top] = await Promise.all([
    db.many("SELECT id, name, image_url, is_food FROM categories WHERE is_active ORDER BY sort_order, name"),
    db.many(`SELECT ${PRODUCT_COLUMNS} FROM ${PRODUCT_FROM} WHERE ${visible("$1")} AND p.price < p.mrp AND p.stock > 0 AND shop_open(v)
      ORDER BY (p.mrp - p.price)::float / p.mrp DESC, p.id LIMIT 10`, [shops]),
    db.many(`SELECT * FROM (SELECT ${PRODUCT_COLUMNS}, row_number() OVER
      (PARTITION BY p.category_id ORDER BY (p.stock > 0 AND shop_open(v)) DESC, p.id) AS rn FROM ${PRODUCT_FROM} WHERE ${visible("$1")}) x WHERE rn <= 8 ORDER BY rn`, [shops]),
  ]);
  const sections = categories
    .map((category) => ({ category, products: top.filter((p) => p.categoryId === category.id) }))
    .filter((s) => s.products.length > 0);
  return { area, categories, deals, sections };
}

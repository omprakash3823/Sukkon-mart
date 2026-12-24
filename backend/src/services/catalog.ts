import { db, type Db } from "../db.js";

export const PRODUCT_COLUMNS = `p.id, p.name, p.description, p.unit, p.mrp, p.price, p.stock, p.image_url,
  p.category_id, p.vendor_id, v.store_name AS vendor_name, v.is_open AS vendor_open`;
const PRODUCT_FROM = `products p JOIN vendors v ON v.id = p.vendor_id JOIN categories c ON c.id = p.category_id`;

/** The single definition of "a customer at this pincode can see this product". */
const visible = (pincodeParam: string) => `v.status = 'approved' AND p.is_active AND NOT p.is_blocked AND NOT p.is_deleted
  AND c.is_active AND EXISTS (SELECT 1 FROM vendor_areas va JOIN delivery_areas a ON a.id = va.area_id
    WHERE va.vendor_id = v.id AND a.is_active AND a.pincode = ${pincodeParam})`;

export const findArea = (pincode: string, t: Db = db) =>
  t.one("SELECT * FROM delivery_areas WHERE pincode=$1 AND is_active", [pincode]);

export const productsByIds = (ids: number[], pincode: string, t: Db = db) =>
  t.many(`SELECT ${PRODUCT_COLUMNS}, v.commission_bps FROM ${PRODUCT_FROM} WHERE p.id = ANY($2) AND ${visible("$1")}`, [pincode, ids]);

export const PAGE_SIZE = 30;
export async function searchProducts(o: { pincode: string; categoryId?: number; vendorId?: number; q?: string; page: number }) {
  const like = o.q ? `%${o.q.replace(/[\\%_]/g, "\\$&")}%` : null;
  const items = await db.many(
    `SELECT ${PRODUCT_COLUMNS} FROM ${PRODUCT_FROM}
     WHERE ${visible("$1")} AND ($2::int IS NULL OR p.category_id = $2) AND ($3::int IS NULL OR p.vendor_id = $3)
       AND ($4::text IS NULL OR p.name ILIKE $4 OR c.name ILIKE $4 OR v.store_name ILIKE $4)
     ORDER BY (p.stock > 0 AND v.is_open) DESC, ($4::text IS NOT NULL AND p.name ILIKE $4) DESC, p.name, p.id
     LIMIT ${PAGE_SIZE + 1} OFFSET $5`,
    [o.pincode, o.categoryId ?? null, o.vendorId ?? null, like, (o.page - 1) * PAGE_SIZE],
  );
  return { items: items.slice(0, PAGE_SIZE), hasMore: items.length > PAGE_SIZE };
}

export async function home(pincode: string) {
  const [area, categories, deals, top] = await Promise.all([
    findArea(pincode),
    db.many("SELECT id, name, image_url FROM categories WHERE is_active ORDER BY sort_order, name"),
    db.many(`SELECT ${PRODUCT_COLUMNS} FROM ${PRODUCT_FROM} WHERE ${visible("$1")} AND p.price < p.mrp AND p.stock > 0 AND v.is_open
      ORDER BY (p.mrp - p.price)::float / p.mrp DESC, p.id LIMIT 10`, [pincode]),
    db.many(`SELECT * FROM (SELECT ${PRODUCT_COLUMNS}, row_number() OVER
      (PARTITION BY p.category_id ORDER BY (p.stock > 0 AND v.is_open) DESC, p.id) AS rn FROM ${PRODUCT_FROM} WHERE ${visible("$1")}) x WHERE rn <= 8 ORDER BY rn`, [pincode]),
  ]);
  const sections = categories
    .map((category) => ({ category, products: top.filter((p) => p.categoryId === category.id) }))
    .filter((s) => s.products.length > 0);
  return { area: area ?? null, categories, deals, sections };
}

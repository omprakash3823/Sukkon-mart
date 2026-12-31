import { db, type Db, type Row } from "../db.js";
import { notFound } from "../lib/http.js";
import { guesses, searchWords } from "../lib/words.js";
import { serve, type Point } from "./range.js";
import { reviewsOf } from "./reviews.js";
import { shelves } from "./shelves.js";

export const PRODUCT_COLUMNS = `p.id, p.name, p.description, p.unit, p.mrp, p.price, p.stock, p.image_url,
  p.group_id, p.color, p.brand, p.rating_avg, p.rating_count, p.max_per_customer,
  (SELECT count(*) FROM products g WHERE g.group_id=p.group_id AND g.is_active AND NOT g.is_blocked AND NOT g.is_deleted) AS options,
  p.category_id, p.vendor_id, v.store_name AS vendor_name, shop_open(v) AS vendor_open,
  CASE WHEN v.is_open AND NOT shop_open(v) THEN to_char(date '2000-01-01' + v.open_time, 'FMHH12:MI AM') END AS opens_at,
  shop_takes_later(v) AS vendor_takes_later`;
/** What the law wants a buyer to see before buying. Only on a product's own page. */
export const PRODUCT_DETAILS = `p.images, p.manufacturer, p.origin_country, p.shelf_life, p.food_type, to_char(p.expires_on, 'YYYY-MM-DD') AS expires_on,
  c.name AS category_name, c.is_food, c.is_returnable, CASE WHEN c.is_food THEN v.fssai ELSE '' END AS fssai`;
/** Nobody can buy food after its use-by date, also when the shop forgets to take it off. */
export const NOT_EXPIRED = "(p.expires_on IS NULL OR p.expires_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date)";
export const PRODUCT_FROM = `products p JOIN vendors v ON v.id = p.vendor_id JOIN categories c ON c.id = p.category_id`;

/** The single definition of "a customer can see this product", given the shops that deliver to them (see range.ts). */
export const visible = (shopsParam: string) => `v.id = ANY(${shopsParam}::int[]) AND v.status = 'approved' AND p.is_active AND NOT p.is_blocked AND NOT p.is_deleted AND c.is_active AND ${NOT_EXPIRED}`;

export const productsByIds = (ids: number[], shops: number[], t: Db = db) =>
  t.many(`SELECT ${PRODUCT_COLUMNS} FROM ${PRODUCT_FROM} WHERE p.id = ANY($2) AND ${visible("$1")}`, [shops, ids]);

/** "Red, UK 8": how one size or colour is called in carts, orders and bills. */
export const optionLabel = (p: Row): string => [p.color, p.unit].filter(Boolean).join(", ");

export const PAGE_SIZE = 30;
/** One card for all sizes of a product: the cheapest that can be bought now. `where` and `params` come from this file. */
export const oneEach = (where: string) => `SELECT DISTINCT ON (p.group_id) ${PRODUCT_COLUMNS}, (p.stock > 0 AND shop_open(v)) AS can_buy FROM ${PRODUCT_FROM}
  WHERE ${where} ORDER BY p.group_id, (p.stock > 0 AND shop_open(v)) DESC, p.price, p.id`;
/** Several shops sell the same thing: show it once, from the nearest shop that can sell it now. `rows` comes from this code, and its $1 is the shops, nearest first (see serve). */
export const onePerItem = (rows: string) => `SELECT DISTINCT ON (lower(y.name), lower(y.unit), lower(y.color), lower(y.brand)) y.* FROM (${rows}) y
  ORDER BY lower(y.name), lower(y.unit), lower(y.color), lower(y.brand), y.can_buy DESC, array_position($1::int[], y.vendor_id), y.price, y.id`;
export const SORTS = {
  relevance: "x.name", price_low: "x.price, x.name", price_high: "x.price DESC, x.name", discount: "(x.mrp - x.price)::float / x.mrp DESC, x.name",
  rating: "x.rating_avg DESC NULLS LAST, x.rating_count DESC, x.name", newest: "x.group_id DESC",
} as const;
export type Search = {
  pincode: string; point: Point | null; categoryId?: number; vendorId?: number; q?: string; page: number;
  sort?: keyof typeof SORTS; brand?: string; minPrice?: number; maxPrice?: number; minDiscount?: number; inStock?: boolean;
};
const TEXT = "concat_ws(' ', p.name, p.brand, p.color, p.unit, c.name, v.store_name)";
const LOOKS_LIKE = 0.45;
const pattern = (s: string) => `%${s.replace(/[\\%_]/g, "\\$&")}%`;

/** `alike` finds words that only look like what was typed, such as "tamato". */
function conditions(o: Search, shops: number[], alike: boolean) {
  const params: unknown[] = [shops], where = [visible("$1")], add = (v: unknown) => `$${params.push(v)}`;
  if (o.categoryId) where.push(`p.category_id = ${add(o.categoryId)}`);
  if (o.vendorId) where.push(`p.vendor_id = ${add(o.vendorId)}`);
  if (o.minPrice != null) where.push(`p.price >= ${add(o.minPrice)}`);
  if (o.maxPrice != null) where.push(`p.price <= ${add(o.maxPrice)}`);
  if (o.minDiscount) where.push(`(p.mrp - p.price)::bigint * 100 >= p.mrp::bigint * ${add(o.minDiscount)}::int`);
  if (o.inStock) where.push("p.stock > 0 AND shop_open(v)");
  for (const { typed, others } of searchWords(o.q ?? "")) {
    if (alike) {
      if (typed.length < 4) continue; // too short to guess
      const w = add(typed);
      const meant = guesses(typed);
      where.push(`(greatest(word_similarity(${w}, p.name), word_similarity(${w}, p.brand), word_similarity(${w}, c.name)) >= ${LOOKS_LIKE}${meant.length ? ` OR ${TEXT} ~* ${add(`\\m(${meant.join("|")})`)}` : ""})`);
    } else {
      const same = `${TEXT} ILIKE ${add(pattern(typed))}`;
      where.push(others.length ? `(${same} OR ${TEXT} ~* ${add(`\\m(${others.join("|")})`)})` : same);
    }
  }
  return { params, add, where };
}

export async function searchProducts(o: Search) {
  const { shops } = await serve(o.pincode, o.point);
  let c = conditions(o, shops, false);
  if (o.q && !(await db.one(`SELECT 1 FROM ${PRODUCT_FROM} WHERE ${c.where.join(" AND ")} LIMIT 1`, c.params))) {
    if (!searchWords(o.q).some((w) => w.typed.length >= 4)) return { items: [], hasMore: false, brands: [] };
    c = conditions(o, shops, true);
  }
  const { params, add, where } = c;
  // Asked before a brand is chosen, so that the others can still be chosen.
  const brands = o.page > 1 ? [] : (await db.many(`SELECT max(p.brand) AS brand FROM ${PRODUCT_FROM} WHERE ${where.join(" AND ")} AND p.brand <> '' GROUP BY lower(p.brand) ORDER BY count(*) DESC, 1 LIMIT 30`, params)).map((r) => r.brand as string);
  if (o.brand) where.push(`lower(p.brand) = lower(${add(o.brand)})`);
  const sort = o.sort ?? "relevance", best = o.q && sort === "relevance" ? `(x.name ILIKE ${add(pattern(o.q))}) DESC,` : "";
  const rows = oneEach(where.join(" AND "));
  const items = await db.many(`SELECT * FROM (${o.vendorId ? rows : onePerItem(rows)}) x ORDER BY x.can_buy DESC, ${best} ${SORTS[sort]}, x.id LIMIT ${PAGE_SIZE + 1} OFFSET ${add((o.page - 1) * PAGE_SIZE)}`, params);
  return { items: items.slice(0, PAGE_SIZE), hasMore: items.length > PAGE_SIZE, brands };
}

/** Other products of the same kind: the same brand and similar names first. */
export async function similarProducts(id: number, pincode: string, point: Point | null) {
  const p = await db.one("SELECT group_id, category_id, name, unit, brand FROM products WHERE id=$1", [id]);
  if (!p) throw notFound("Product");
  const { shops } = await serve(pincode, point);
  return db.many(`SELECT * FROM (${onePerItem(oneEach(`${visible("$1")} AND p.category_id=$2 AND p.group_id<>$3 AND NOT (lower(p.name)=lower($4) AND lower(p.unit)=lower($6)) AND p.stock > 0`))}) x
    ORDER BY x.can_buy DESC, similarity(x.name, $4) + CASE WHEN x.brand <> '' AND lower(x.brand)=lower($5) THEN 0.3 ELSE 0 END DESC, x.rating_avg DESC NULLS LAST, x.id LIMIT 10`, [shops, p.categoryId, p.groupId, p.name, p.brand, p.unit]);
}

/** Everything on a product's own page, with its other sizes and colours. */
export async function productPage(id: number): Promise<Row> {
  const open = `p.is_active AND NOT p.is_deleted AND NOT p.is_blocked AND v.status='approved' AND c.is_active AND ${NOT_EXPIRED}`;
  const p = await db.one(`SELECT ${PRODUCT_COLUMNS}, ${PRODUCT_DETAILS}, (SELECT return_days FROM settings) AS return_days,
      (SELECT round(avg(r.rating),1) FROM reviews r JOIN products g ON g.id=r.group_id WHERE g.vendor_id=p.vendor_id AND NOT r.is_hidden) AS vendor_rating
    FROM ${PRODUCT_FROM} WHERE p.id=$1 AND ${open}`, [id]);
  if (!p) throw notFound("Product");
  const variants = await db.many(`SELECT p.id, p.color, p.unit, p.price, p.mrp, p.stock, p.image_url FROM ${PRODUCT_FROM} WHERE p.group_id=$1 AND ${open} ORDER BY p.color, p.id`, [p.groupId]);
  const { isReturnable, ...rest } = p;
  return { ...rest, returnDays: isReturnable ? p.returnDays : 0, variants, reviews: (await reviewsOf(p.groupId, 1)).items.slice(0, 3) };
}

/** `userId` adds the rows that are about one person. */
export async function home(pincode: string, point: Point | null, userId: number | null = null) {
  const { area, shops } = await serve(pincode, point);
  const [categories, deals, top, banners, rows] = await Promise.all([
    db.many("SELECT id, name, image_url, is_food FROM categories WHERE is_active ORDER BY sort_order, name"),
    db.many(`SELECT * FROM (${onePerItem(oneEach(`${visible("$1")} AND p.price < p.mrp AND p.stock > 0 AND shop_open(v)`))}) x ORDER BY (x.image_url IS NULL), (x.mrp - x.price)::float / x.mrp DESC, x.id LIMIT 10`, [shops]),
    db.many(`SELECT * FROM (SELECT x.*, row_number() OVER (PARTITION BY x.category_id ORDER BY x.can_buy DESC, x.id) AS rn FROM (${onePerItem(oneEach(visible("$1")))}) x) y WHERE rn <= 8 ORDER BY rn`, [shops]),
    db.many(`SELECT id, title, image_url, link_type, link_value FROM banners WHERE is_active AND ${RUNNING} AND (pincodes = '{}' OR $1 = ANY(pincodes)) ORDER BY sort_order, id LIMIT 10`, [pincode]),
    shelves(shops, userId),
  ]);
  const sections = categories
    .map((category) => ({ category, products: top.filter((p) => p.categoryId === category.id) }))
    .filter((s) => s.products.length > 0);
  // What is already under the deals comes last, so that the two rows do not show the same things.
  const inDeals = new Set(deals.map((p) => p.id)), isNew = (p: Row) => !inDeals.has(p.id);
  const recommended = [...rows.recommended.filter(isNew), ...rows.recommended.filter((p) => !isNew(p))].slice(0, 10);
  return { area, categories, deals, sections, banners, ...rows, recommended };
}
/** Between the first and the last day, in India. */
export const RUNNING = "(starts_on IS NULL OR starts_on <= (now() AT TIME ZONE 'Asia/Kolkata')::date) AND (ends_on IS NULL OR ends_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date)";

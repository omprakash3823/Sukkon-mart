import { db, type Row } from "../db.js";
import { notFound } from "../lib/http.js";
import { oneEach, onePerItem, PRODUCT_COLUMNS, PRODUCT_FROM, visible } from "./catalog.js";
import { serve, type Point } from "./range.js";

/** Rows of products and shops that follow from real orders. A row with nothing true to say stays empty, and the app then leaves it out. */

const SIZE = 10;
/** Orders that were cancelled or never paid say nothing, and neither does a shop owner who buys in the own shop. */
const SALES = `order_items i JOIN vendor_orders vo ON vo.id=i.vendor_order_id AND vo.status NOT IN ('awaiting_payment','cancelled','refunded') JOIN orders o ON o.id=vo.order_id
  JOIN products s ON s.id=i.product_id JOIN vendors sv ON sv.id=s.vendor_id AND sv.owner_user_id<>o.user_id`;
const canBuy = () => `${visible("$1")} AND p.stock > 0 AND shop_open(v)`;

/** One buyer is not a trend, so at least two different people must have bought it. */
const popular = (shops: number[], days: number, limit: number) => db.many(
  `SELECT * FROM (${onePerItem(`SELECT x.*, t.people, t.pieces FROM (${oneEach(canBuy())}) x JOIN (SELECT s.group_id, count(DISTINCT o.user_id) AS people, sum(i.qty - i.refunded_qty) AS pieces FROM ${SALES}
     WHERE o.created_at > now() - make_interval(days => $2) GROUP BY s.group_id HAVING count(DISTINCT o.user_id) >= 2) t ON t.group_id=x.group_id`)}) z
   ORDER BY z.people DESC, z.pieces DESC, z.id LIMIT $3`, [shops, days, limit]);

/** The very size and colour this person had delivered: most often first, then the latest. */
const buyAgain = (shops: number[], userId: number) => db.many(
  `SELECT * FROM (${onePerItem(`SELECT ${PRODUCT_COLUMNS}, true AS can_buy, t.times, t.latest FROM (SELECT i.product_id, count(DISTINCT o.id) AS times, max(o.id) AS latest FROM ${SALES} WHERE o.user_id=$2 AND vo.status='delivered' GROUP BY i.product_id) t
     JOIN ${PRODUCT_FROM} ON p.id=t.product_id WHERE ${canBuy()}`)}) z ORDER BY z.times DESC, z.latest DESC, z.id LIMIT ${SIZE}`, [shops, userId]);

/** From the categories this person buys or saves, what they do not have yet, also not from another shop: the best rated first. Twice as many as are shown (see home). */
const recommended = (shops: number[], userId: number) => db.many(
  `WITH had AS (SELECT DISTINCT s.group_id, s.category_id, lower(s.name) AS name FROM ${SALES} WHERE o.user_id=$2),
     likes AS (SELECT category_id FROM had UNION SELECT q.category_id FROM wishlist w JOIN products q ON q.id=w.product_id WHERE w.user_id=$2)
   SELECT * FROM (${onePerItem(oneEach(`${canBuy()} AND p.category_id IN (SELECT category_id FROM likes) AND p.group_id NOT IN (SELECT group_id FROM had) AND lower(p.name) NOT IN (SELECT name FROM had)`))}) x
   ORDER BY x.rating_avg DESC NULLS LAST, x.rating_count DESC, (x.image_url IS NULL), (x.mrp - x.price)::float / x.mrp DESC, x.id LIMIT ${SIZE * 2}`, [shops, userId]);

const STORE = `v.id, v.store_name, shop_open(v) AS is_open, CASE WHEN v.is_open AND NOT shop_open(v) THEN to_char(date '2000-01-01' + v.open_time, 'FMHH12:MI AM') END AS opens_at,
  (SELECT round(avg(r.rating),1) FROM reviews r JOIN products g ON g.id=r.group_id WHERE g.vendor_id=v.id AND NOT r.is_hidden) AS rating,
  (SELECT count(*) FROM reviews r JOIN products g ON g.id=r.group_id WHERE g.vendor_id=v.id AND NOT r.is_hidden) AS rating_count`;
/** Shops that deliver here and have something to sell: those with the most customers in the last 90 days first. */
const stores = (shops: number[]) => db.many(
  `SELECT ${STORE}, n.products FROM vendors v JOIN (SELECT p.vendor_id, count(DISTINCT p.group_id) AS products FROM ${PRODUCT_FROM} WHERE ${visible("$1")} GROUP BY p.vendor_id) n ON n.vendor_id=v.id
   ORDER BY shop_open(v) DESC, (SELECT count(DISTINCT o.user_id) FROM vendor_orders vo JOIN orders o ON o.id=vo.order_id WHERE vo.vendor_id=v.id AND vo.status='delivered' AND o.created_at > now() - interval '90 days') DESC, v.store_name LIMIT ${SIZE}`, [shops]);

export async function shelves(shops: number[], userId: number | null) {
  const [bestSellers, week, again, forYou, near] = await Promise.all([
    popular(shops, 90, SIZE), popular(shops, 7, SIZE * 2), userId ? buyAgain(shops, userId) : [], userId ? recommended(shops, userId) : [], stores(shops),
  ]);
  const key = (p: Row) => [p.name, p.unit, p.color, p.brand].join("\n").toLowerCase(), best = new Set(bestSellers.map(key));
  return { bestSellers, trending: week.filter((p) => !best.has(key(p))).slice(0, SIZE), buyAgain: again, recommended: forYou, stores: near };
}

/** One shop's page. Its products come from the ordinary product list. [here] says whether it delivers to this address. */
export async function storePage(id: number, pincode: string, point: Point | null): Promise<Row> {
  const { area, shops } = await serve(pincode, point);
  const v = await db.one(`SELECT ${STORE}, v.fssai FROM vendors v WHERE v.id=$1 AND v.status='approved'`, [id]);
  if (!v) throw notFound("Shop");
  return { ...v, here: shops.includes(id), etaMinutes: area?.etaMinutes ?? null };
}

/** In at least two orders together with this product. */
export async function boughtTogether(id: number, pincode: string, point: Point | null) {
  const p = await db.one("SELECT group_id FROM products WHERE id=$1", [id]);
  if (!p) throw notFound("Product");
  const { shops } = await serve(pincode, point);
  return db.many(
    `SELECT * FROM (${onePerItem(`SELECT x.*, t.n FROM (${oneEach(`${canBuy()} AND p.group_id<>$2`)}) x JOIN (SELECT s.group_id, count(DISTINCT o.id) AS n FROM ${SALES}
       WHERE o.id IN (SELECT o.id FROM ${SALES} WHERE s.group_id=$2) GROUP BY s.group_id HAVING count(DISTINCT o.id) >= 2) t ON t.group_id=x.group_id`)}) z ORDER BY z.n DESC, z.id LIMIT ${SIZE}`, [shops, p.groupId]);
}

import { z } from "zod";
import { db, tx, type Db } from "../db.js";
import { conflict, f, notFound } from "../lib/http.js";

/** Ratings by people who received the product. All sizes and colours share them. */

export const reviewBody = z.object({ rating: z.number({ error: "Choose 1 to 5 stars" }).int().min(1, "Choose 1 to 5 stars").max(5), body: f.optText(1000) });
const PAGE = 20;

/** Kept on every size, so that lists can show and sort by it without counting again. */
export const recount = (t: Db, groupId: number) => t.run(
  `UPDATE products SET rating_avg=r.a, rating_count=r.n FROM (SELECT round(avg(rating),2) AS a, count(*) AS n FROM reviews WHERE group_id=$1 AND NOT is_hidden) r WHERE group_id=$1`, [groupId]);

/** Only the first name is shown. */
export async function reviewsOf(groupId: number, page: number) {
  const rows = await db.many(
    `SELECT r.id, r.rating, r.body, r.updated_at AS created_at, coalesce(nullif(split_part(trim(u.name),' ',1),''),'Customer') AS name FROM reviews r JOIN users u ON u.id=r.user_id
     WHERE r.group_id=$1 AND NOT r.is_hidden ORDER BY (r.body<>'') DESC, r.id DESC LIMIT ${PAGE + 1} OFFSET $2`, [groupId, (page - 1) * PAGE]);
  return { items: rows.slice(0, PAGE), hasMore: rows.length > PAGE };
}
const groupOf = async (productId: number): Promise<number> => {
  const p = await db.one("SELECT group_id FROM products WHERE id=$1", [productId]);
  if (!p) throw notFound("Product");
  return p.groupId;
};
export const reviewsFor = async (productId: number, page: number) => reviewsOf(await groupOf(productId), page);

const BOUGHT = `EXISTS (SELECT 1 FROM order_items i JOIN products p ON p.id=i.product_id JOIN vendor_orders vo ON vo.id=i.vendor_order_id JOIN orders o ON o.id=vo.order_id
  JOIN vendors v ON v.id=vo.vendor_id WHERE p.group_id=$2 AND o.user_id=$1 AND vo.status IN ('delivered','refunded') AND v.owner_user_id<>$1)`;
/** May this person review it, and what did they write before? */
export async function myReview(userId: number, productId: number) {
  const g = await groupOf(productId);
  return { allowed: (await db.one(`SELECT ${BOUGHT} AS ok`, [userId, g]))!.ok as boolean, review: (await db.one("SELECT rating, body FROM reviews WHERE user_id=$1 AND group_id=$2", [userId, g])) ?? null };
}
export async function saveReview(userId: number, productId: number, b: z.infer<typeof reviewBody>) {
  const g = await groupOf(productId);
  if (!(await db.one(`SELECT ${BOUGHT} AS ok`, [userId, g]))!.ok) throw conflict("not_bought", "You can review a product after it was delivered to you");
  await tx(async (t) => {
    await t.run("SELECT id FROM products WHERE id=$1 FOR UPDATE", [g]);
    // A review that was hidden stays hidden when it is edited, until someone has looked at it.
    await t.run("INSERT INTO reviews (user_id, group_id, rating, body) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, group_id) DO UPDATE SET rating=$3, body=$4, updated_at=now()", [userId, g, b.rating, b.body]);
    await recount(t, g);
  });
}
/** What this person wrote, and what they received but have not rated yet. */
export async function reviewsBy(userId: number) {
  const [mine, waiting] = await Promise.all([
    db.many("SELECT r.group_id AS product_id, p.name, p.image_url, r.rating, r.body, r.updated_at AS created_at FROM reviews r JOIN products p ON p.id=r.group_id WHERE r.user_id=$1 ORDER BY r.updated_at DESC LIMIT 100", [userId]),
    db.many(`SELECT p.group_id AS product_id, (array_agg(i.name ORDER BY i.id DESC))[1] AS name, (array_agg(i.image_url ORDER BY i.id DESC))[1] AS image_url, max(vo.delivered_at) AS delivered_at
      FROM order_items i JOIN products p ON p.id=i.product_id JOIN vendor_orders vo ON vo.id=i.vendor_order_id JOIN orders o ON o.id=vo.order_id JOIN vendors v ON v.id=vo.vendor_id
      WHERE o.user_id=$1 AND vo.status='delivered' AND v.owner_user_id<>$1 AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.user_id=$1 AND r.group_id=p.group_id) GROUP BY p.group_id ORDER BY max(vo.delivered_at) DESC LIMIT 30`, [userId]),
  ]);
  return { mine, waiting };
}
export async function removeReviewsOf(t: Db, userId: number) {
  for (const { groupId } of await t.many("DELETE FROM reviews WHERE user_id=$1 RETURNING group_id", [userId])) await recount(t, groupId);
}

/* ---------- admin ---------- */
export const reviewList = (q: string, status: string, limit: number, offset: number) => db.many(
  `SELECT r.*, p.name AS product, v.store_name, u.name, u.phone FROM reviews r JOIN products p ON p.id=r.group_id JOIN vendors v ON v.id=p.vendor_id JOIN users u ON u.id=r.user_id
   WHERE (p.name ILIKE $1 OR v.store_name ILIKE $1) AND ($2='' OR r.is_hidden=($2='hidden')) ORDER BY r.updated_at DESC, r.id DESC LIMIT $3 OFFSET $4`, [q, status, limit, offset]);
export const hideReview = (id: number, hidden: boolean) => tx(async (t) => {
  const r = await t.one("UPDATE reviews SET is_hidden=$2 WHERE id=$1 RETURNING group_id", [id, hidden]);
  if (!r) throw notFound("Review");
  await recount(t, r.groupId);
});

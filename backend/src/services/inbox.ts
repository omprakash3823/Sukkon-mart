import { z } from "zod";
import { db, tx } from "../db.js";
import { conflict, f, notFound } from "../lib/http.js";
import { flushPush } from "./push.js";

/** The list of notifications in the app, and messages you send to all customers. */

export const sideOf = z.enum(["customer", "shop", "rider"]).default("customer");
const PAGE = 30;
export async function inbox(userId: number, side: string, page: number) {
  const rows = await db.many("SELECT id, title, body, order_id, product_id, created_at, seen_at IS NOT NULL AS seen FROM notifications WHERE user_id=$1 AND side=$2 ORDER BY id DESC LIMIT $3 OFFSET $4", [userId, side, PAGE + 1, (page - 1) * PAGE]);
  return { items: rows.slice(0, PAGE), hasMore: rows.length > PAGE };
}
export const unread = async (userId: number) => ({ customer: 0, shop: 0, rider: 0, ...Object.fromEntries((await db.many("SELECT side, count(*) AS n FROM notifications WHERE user_id=$1 AND seen_at IS NULL GROUP BY side", [userId])).map((r) => [r.side, r.n])) });
/** Up to the newest one that was on screen: one that arrives meanwhile stays new. */
export const markSeen = (userId: number, side: string, upTo: number) => db.run("UPDATE notifications SET seen_at=now() WHERE user_id=$1 AND side=$2 AND id<=$3 AND seen_at IS NULL", [userId, side, upTo]);

export const broadcastBody = z.object({
  title: f.text("Title", 60), body: f.text("Message", 240), productId: z.number().int().positive().max(2147483647).nullable().default(null), pincodes: z.array(f.pincode).max(200).default([]),
});
/** Customers who switched offers off are left out. */
const PEOPLE = `FROM users u WHERE NOT u.is_blocked AND u.deleted_at IS NULL AND u.wants_offers AND ($1::text[] = '{}' OR EXISTS (SELECT 1 FROM addresses a WHERE a.user_id=u.id AND a.pincode = ANY($1)))`;
export const broadcastReach = async (pincodes: string[]): Promise<number> => (await db.one(`SELECT count(*) AS n ${PEOPLE}`, [pincodes]))!.n;
export async function sendBroadcast(b: z.infer<typeof broadcastBody>) {
  const people = await tx(async (t) => {
    await t.run("SELECT pg_advisory_xact_lock(hashtext('broadcast'))");
    if (await t.one("SELECT 1 FROM broadcasts WHERE title=$1 AND body=$2 AND created_at > now() - interval '1 hour'", [b.title, b.body])) throw conflict("already_sent", "This message was sent already, less than an hour ago");
    if (b.productId && !(await t.one("SELECT 1 FROM products WHERE id=$1 AND NOT is_deleted", [b.productId]))) throw notFound("Product");
    const { id } = (await t.one("INSERT INTO broadcasts (title, body, product_id, pincodes) VALUES ($1,$2,$3,$4) RETURNING id", [b.title, b.body, b.productId, b.pincodes]))!;
    const n = await t.run(`INSERT INTO notifications (user_id, side, product_id, tag, title, body, broadcast_id) SELECT u.id, 'customer', $2::int, 'offer-' || $3::int, $4, $5, $3::int ${PEOPLE}`, [b.pincodes, b.productId, id, b.title, b.body]);
    if (!n) throw conflict("nobody", "Nobody would get this message. Check the pincodes.");
    await t.run("UPDATE broadcasts SET people=$2 WHERE id=$1", [id, n]);
    return n;
  });
  void flushPush();
  return { people };
}
export const broadcastList = () => db.many(`SELECT b.*, p.name AS product_name, (SELECT count(*) FROM notifications n WHERE n.broadcast_id=b.id AND n.seen_at IS NOT NULL) AS seen FROM broadcasts b LEFT JOIN products p ON p.id=b.product_id ORDER BY b.id DESC LIMIT 100`);

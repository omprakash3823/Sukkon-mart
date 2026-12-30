import { db } from "../db.js";
import { conflict, notFound } from "../lib/http.js";
import { PRODUCT_COLUMNS, productsByIds } from "./catalog.js";
import { serve, type Point } from "./range.js";

/** Products someone wants to remember, and those they are waiting for. */

const MOST = 200;
/** Also shows what can't be bought at this address, so that nothing seems to have disappeared. */
export async function wishlist(userId: number, pincode: string, point: Point | null) {
  const rows = await db.many(`SELECT ${PRODUCT_COLUMNS} FROM wishlist w JOIN products p ON p.id=w.product_id JOIN vendors v ON v.id=p.vendor_id JOIN categories c ON c.id=p.category_id
    WHERE w.user_id=$1 AND NOT p.is_deleted AND NOT p.is_blocked ORDER BY w.created_at DESC, p.id`, [userId]);
  const here = new Set((await productsByIds(rows.map((p) => p.id), (await serve(pincode, point)).shops)).map((p) => p.id));
  return rows.map((p) => ({ ...p, here: here.has(p.id) }));
}
export const marks = async (userId: number) => ({
  wished: (await db.many("SELECT product_id FROM wishlist WHERE user_id=$1", [userId])).map((r) => r.productId as number),
  waiting: (await db.many("SELECT product_id FROM stock_alerts WHERE user_id=$1", [userId])).map((r) => r.productId as number),
});
export async function mark(table: "wishlist" | "stock_alerts", userId: number, productId: number, on: boolean) {
  if (!on) return void (await db.run(`DELETE FROM ${table} WHERE user_id=$1 AND product_id=$2`, [userId, productId]));
  const p = await db.one("SELECT stock FROM products WHERE id=$1 AND NOT is_deleted AND NOT is_blocked", [productId]);
  if (!p) throw notFound("Product");
  if (table === "stock_alerts" && p.stock > 0) throw conflict("in_stock", "This product is in stock again");
  if ((await db.one(`SELECT count(*) AS n FROM ${table} WHERE user_id=$1`, [userId]))!.n >= MOST) throw conflict("full", `You can save at most ${MOST} products. Remove some first.`);
  await db.run(`INSERT INTO ${table} (user_id, product_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [userId, productId]);
}

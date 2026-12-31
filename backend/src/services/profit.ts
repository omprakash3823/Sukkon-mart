import { db } from "../db.js";

/**
 * What a shop earned on its goods in the last `days` days: price less what it paid, for what was delivered and not refunded.
 * An item sold before its buying price was filled in counts with the price of today. Delivery, coupons, commission and GST are not part of it.
 */
export async function profitReport(vendorId: number, days: number) {
  const items = await db.many(
    `SELECT x.*, CASE WHEN x.cost IS NOT NULL THEN x.sales - x.cost END AS profit FROM (
       SELECT i.product_id, max(p.name) AS name, concat_ws(', ', nullif(max(p.color), ''), max(p.unit)) AS unit, sum(i.qty - i.refunded_qty)::int AS qty, sum(i.price * (i.qty - i.refunded_qty)) AS sales,
         CASE WHEN bool_and(coalesce(i.cost_price, p.cost_price) IS NOT NULL) THEN sum(coalesce(i.cost_price, p.cost_price) * (i.qty - i.refunded_qty)) END AS cost
       FROM order_items i JOIN vendor_orders vo ON vo.id=i.vendor_order_id JOIN products p ON p.id=i.product_id
       WHERE vo.vendor_id=$1 AND vo.status='delivered' AND i.qty > i.refunded_qty AND (vo.delivered_at AT TIME ZONE 'Asia/Kolkata')::date > (now() AT TIME ZONE 'Asia/Kolkata')::date - $2::int
       GROUP BY i.product_id) x ORDER BY profit DESC NULLS LAST, x.sales DESC, x.product_id`, [vendorId, days]);
  const known = items.filter((i) => i.cost != null), sum = (list: typeof items, k: string) => list.reduce((a, i) => a + Number(i[k]), 0);
  const { missing } = (await db.one("SELECT count(*) AS missing FROM products WHERE vendor_id=$1 AND NOT is_deleted AND cost_price IS NULL", [vendorId]))!;
  // Sales without a buying price stay apart: as profit they would look far too good.
  return { items, sales: sum(known, "sales"), cost: sum(known, "cost"), profit: sum(known, "profit"), unknownSales: sum(items.filter((i) => i.cost == null), "sales"), missing };
}

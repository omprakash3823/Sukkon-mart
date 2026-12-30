import { z } from "zod";
import { db, type Db, type Row } from "../db.js";
import { f } from "../lib/http.js";
import { RUNNING } from "./catalog.js";

/** Discount codes. The platform pays for them, so a shop's earning and bill never change. */

const day = f.day.nullable().or(z.literal("").transform(() => null)).default(null);
export const dates = { startsOn: day, endsOn: day };
export const datesInOrder = (b: { startsOn: string | null; endsOn: string | null }) => !b.startsOn || !b.endsOn || b.endsOn >= b.startsOn;
const count = z.number().int().min(1).max(10_000_000).nullable();
export const couponBody = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/, "A code has 3 to 20 letters or digits, without spaces"), title: f.optText(120),
  kind: z.enum(["percent", "flat"]), value: z.number({ error: "Enter the discount" }).int().min(1, "Enter the discount").max(100_000_000), maxDiscount: f.paise.min(1).nullable(), minSubtotal: f.paise.default(0),
  ...dates, totalLimit: count, perUserLimit: count, firstOrderOnly: z.boolean(), isListed: z.boolean(), isActive: z.boolean(),
}).refine((b) => b.kind !== "percent" || b.value <= MOST * 100, "A coupon can take off at most 90%").refine(datesInOrder, "The last day is before the first day");
/** Every order keeps something to pay, because a payment of ₹0 is not possible. */
const MOST = 90;

const COLUMNS = ["code", "title", "kind", "value", "max_discount", "min_subtotal", "starts_on", "ends_on", "total_limit", "per_user_limit", "first_order_only", "is_listed", "is_active"];
const values = (b: z.infer<typeof couponBody>) => [b.code, b.title, b.kind, b.value, b.maxDiscount, b.minSubtotal, b.startsOn, b.endsOn, b.totalLimit, b.perUserLimit, b.firstOrderOnly, b.isListed, b.isActive];
export const addCoupon = (b: z.infer<typeof couponBody>) => db.one(`INSERT INTO coupons (${COLUMNS.join()}) VALUES (${COLUMNS.map((_, i) => `$${i + 1}`).join()}) RETURNING id`, values(b));
export const editCoupon = (id: number, b: z.infer<typeof couponBody>) => db.run(`UPDATE coupons SET ${COLUMNS.map((c, i) => `${c}=$${i + 1}`).join()} WHERE id=$${COLUMNS.length + 1}`, [...values(b), id]);

/** An order that was cancelled completely gives the coupon back. */
const USED = "SELECT 1 FROM orders o WHERE o.coupon_id=c.id AND EXISTS (SELECT 1 FROM vendor_orders vo WHERE vo.order_id=o.id AND vo.status<>'cancelled')";
export const couponList = () => db.many(`SELECT c.*, to_char(starts_on,'YYYY-MM-DD') AS starts_on, to_char(ends_on,'YYYY-MM-DD') AS ends_on, (SELECT count(*) FROM (${USED}) u) AS used,
  (SELECT coalesce(-sum(l.amount),0) FROM platform_ledger l JOIN vendor_orders vo ON vo.id=l.vendor_order_id JOIN orders o ON o.id=vo.order_id WHERE l.type LIKE 'coupon%' AND o.coupon_id=c.id) AS cost FROM coupons c ORDER BY c.is_active DESC, c.id DESC`);
export const offers = () => db.many(`SELECT code, title, kind, value, max_discount, min_subtotal, first_order_only, to_char(ends_on,'YYYY-MM-DD') AS ends_on FROM coupons c
  WHERE is_active AND is_listed AND ${RUNNING} AND (total_limit IS NULL OR (SELECT count(*) FROM (${USED}) u) < total_limit) ORDER BY min_subtotal, id LIMIT 20`);

const rs = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export type Applied = { id: number | null; code: string; discount: number; problem: string | null };
/**
 * What a code is worth for this cart. Without a user the personal limits are checked later, when the order is placed.
 * `lock` holds the coupon until the order is saved, so that the last one cannot be used twice.
 */
export async function applyCoupon(t: Db, code: string, subtotal: number, userId: number | null, lock = false): Promise<Applied> {
  const c: Row | undefined = await t.one(`SELECT *, ${RUNNING} AS running FROM coupons WHERE code=upper($1) ${lock ? "FOR UPDATE" : ""}`, [code]);
  const no = (problem: string): Applied => ({ id: null, code: code.toUpperCase(), discount: 0, problem });
  if (!c || !c.isActive) return no("This coupon code does not work");
  if (!c.running) return no("This coupon is not valid today");
  if (subtotal < c.minSubtotal) return no(`Add items worth ${rs(c.minSubtotal - subtotal)} more to use this coupon`);
  const used = async (extra: string, params: unknown[]) => (await t.one(`SELECT count(*) AS n FROM coupons c JOIN orders o ON o.coupon_id=c.id WHERE c.id=$1 ${extra} AND EXISTS (SELECT 1 FROM vendor_orders vo WHERE vo.order_id=o.id AND vo.status<>'cancelled')`, [c.id, ...params]))!.n as number;
  if (c.totalLimit != null && (await used("", [])) >= c.totalLimit) return no("This coupon has been used up");
  if (userId != null) {
    if (c.perUserLimit != null && (await used("AND o.user_id=$2", [userId])) >= c.perUserLimit) return no("You have already used this coupon");
    if (c.firstOrderOnly && (await t.one("SELECT 1 FROM orders o JOIN vendor_orders vo ON vo.order_id=o.id WHERE o.user_id=$1 AND vo.status<>'cancelled' LIMIT 1", [userId]))) return no("This coupon is only for your first order");
  }
  const full = c.kind === "flat" ? c.value : Math.floor((subtotal * c.value) / 10_000);
  return { id: c.id, code: c.code, discount: Math.min(full, c.maxDiscount ?? Infinity, Math.floor((subtotal * MOST) / 100)), problem: null };
}

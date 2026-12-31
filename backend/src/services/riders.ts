import { z } from "zod";
import { db, tx, type Db, type Row } from "../db.js";
import { badRequest, conflict, f, notFound } from "../lib/http.js";
import { codeOf } from "./orders.js";
import { newPickupCode } from "./pickup.js";
import { flushPush, notify } from "./push.js";

/**
 * Delivery people. A shop has its own, who only deliver its orders. Sukoon Mart's (vendor NULL) can deliver for every shop.
 * They use the same app and login as customers. What cash they carry is kept in rider_cash.
 */

export const riderBody = z.object({ phone: f.phone, name: f.text("Name", 60) });
export const riderChange = z.object({ isActive: z.boolean() });
export const cashBody = z.object({ amount: f.paise.min(1, "Enter the amount") });
export const assignBody = z.object({ riderId: z.number().int().positive().nullable() });
export const rateBody = z.object({ payPerDelivery: f.paise });
export const payBody = z.object({ amount: f.paise.min(1, "Enter the amount"), note: f.text("Reference", 200) });
export const placeBody = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
const OPEN = "'accepted','packed','out_for_delivery'";
const CASH = "(SELECT coalesce(sum(amount),0) FROM rider_cash WHERE rider_id=d.id)", DUE = "(SELECT coalesce(sum(amount),0) FROM rider_pay WHERE rider_id=d.id)";

export const riderList = (vendorId: number | null) => db.many(
  `SELECT d.id, d.name, u.phone, d.is_active, d.pay_per_delivery, ${DUE} AS pay_due, ${CASH} AS cash, (SELECT count(*) FROM vendor_orders WHERE delivery_partner_id=d.id AND status IN (${OPEN})) AS open_orders,
     (SELECT count(*) FROM vendor_orders WHERE delivery_partner_id=d.id AND status='delivered') AS delivered
   FROM riders d JOIN users u ON u.id=d.user_id WHERE d.vendor_id IS NOT DISTINCT FROM $1 AND u.deleted_at IS NULL ORDER BY d.is_active DESC, d.name, d.id`, [vendorId]);

export async function addRider(vendorId: number | null, b: z.infer<typeof riderBody>) {
  const u = await db.one("SELECT id FROM users WHERE phone=$1 AND NOT is_blocked", [b.phone]);
  if (!u) throw badRequest("no_user", "No account has this mobile number. Ask the person to sign up in the Sukoon Mart app first.");
  await db.run("INSERT INTO riders (user_id, vendor_id, name) VALUES ($1,$2,$3) ON CONFLICT (user_id, coalesce(vendor_id, 0)) DO UPDATE SET name=$3, is_active=true", [u.id, vendorId, b.name]);
}
/** Locks one of this shop's (or Sukoon Mart's) own riders. */
async function own(t: Db, id: number, vendorId: number | null): Promise<Row> {
  const d = await t.one("SELECT d.* FROM riders d WHERE d.id=$1 AND d.vendor_id IS NOT DISTINCT FROM $2 FOR UPDATE", [id, vendorId]);
  if (!d) throw notFound("Delivery person");
  return d;
}
export const setRiderActive = (id: number, vendorId: number | null, on: boolean) => tx(async (t) => {
  await own(t, id, vendorId);
  if (!on && (await t.one(`SELECT 1 FROM vendor_orders WHERE delivery_partner_id=$1 AND status IN (${OPEN})`, [id]))) throw conflict("open_orders", "This person still has orders to deliver. Give those to someone else first.");
  await t.run("UPDATE riders SET is_active=$2 WHERE id=$1", [id, on]);
});
/** The rider has handed over cash. */
export const takeCash = (id: number, vendorId: number | null, amount: number) => tx(async (t) => {
  await own(t, id, vendorId);
  const { cash } = (await t.one("SELECT coalesce(sum(amount),0) AS cash FROM rider_cash WHERE rider_id=$1", [id]))!;
  if (amount > cash) throw badRequest("too_much", `This person has only ₹${cash / 100} to hand over`);
  await t.run("INSERT INTO rider_cash (rider_id, amount) VALUES ($1,$2)", [id, -amount]);
});

/* ---------- what they earn ---------- */
/** For deliveries from now on. */
export const setRate = (id: number, vendorId: number | null, amount: number) => tx(async (t) => {
  await own(t, id, vendorId);
  await t.run("UPDATE riders SET pay_per_delivery=$2 WHERE id=$1", [id, amount]);
});
/** Writes down money that you have given the rider. */
export async function payRider(id: number, vendorId: number | null, b: z.infer<typeof payBody>) {
  await tx(async (t) => {
    const d = await own(t, id, vendorId), { due } = (await t.one("SELECT coalesce(sum(amount),0) AS due FROM rider_pay WHERE rider_id=$1", [id]))!;
    if (b.amount > due) throw badRequest("too_much", `This person has earned only ₹${due / 100} that is not paid yet`);
    await t.run("INSERT INTO rider_pay (rider_id, amount, note) VALUES ($1,$2,$3)", [id, -b.amount, b.note]);
    await notify(t, { userId: d.userId, side: "rider", tag: `pay-${id}`, title: "You have been paid", body: `₹${(b.amount / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}, reference ${b.note}` });
  });
  void flushPush();
}
export async function riderEarnings(userId: number, page: number) {
  const day = "(p.created_at AT TIME ZONE 'Asia/Kolkata')::date", today = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
  const sums = await db.one(`SELECT coalesce(sum(p.amount),0) AS due, coalesce(sum(p.amount) FILTER (WHERE p.amount>0 AND ${day}=${today}),0) AS today,
    coalesce(sum(p.amount) FILTER (WHERE p.amount>0 AND ${day}>${today}-7),0) AS week, coalesce(sum(p.amount) FILTER (WHERE p.amount>0 AND date_trunc('month',${day})=date_trunc('month',${today})),0) AS month
    FROM rider_pay p JOIN riders d ON d.id=p.rider_id WHERE d.user_id=$1`, [userId]);
  const rows = await db.many(`SELECT p.id, p.amount, p.note, p.created_at, coalesce(v.store_name,'Sukoon Mart') AS works_for, 'SM' || (100000 + vo.order_id) AS order_code
    FROM rider_pay p JOIN riders d ON d.id=p.rider_id LEFT JOIN vendors v ON v.id=d.vendor_id LEFT JOIN vendor_orders vo ON vo.id=p.vendor_order_id WHERE d.user_id=$1 ORDER BY p.id DESC LIMIT ${PAGE + 1} OFFSET $2`, [userId, (page - 1) * PAGE]);
  return { ...sums, items: rows.slice(0, PAGE), hasMore: rows.length > PAGE };
}

/** `vendorId` undefined means the admin, who may use Sukoon Mart's riders and those of the shop itself. */
export async function assignRider(voId: number, riderId: number | null, vendorId?: number) {
  await tx(async (t) => {
    const ref = await t.one("SELECT order_id FROM vendor_orders WHERE id=$1 AND ($2::int IS NULL OR vendor_id=$2)", [voId, vendorId ?? null]);
    if (!ref) throw notFound("Order");
    const order = (await t.one("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [ref.orderId]))!, vo = (await t.one("SELECT * FROM vendor_orders WHERE id=$1", [voId]))!;
    if (!["accepted", "packed", "out_for_delivery"].includes(vo.status)) throw conflict("bad_status", "Choose a delivery person after the order is accepted and before it is delivered");
    if (vo.deliveryPartnerId === riderId) return;
    const before = vo.deliveryPartnerId && (await t.one("SELECT user_id, vendor_id FROM riders WHERE id=$1", [vo.deliveryPartnerId]));
    if (vendorId !== undefined && before && before.vendorId == null) throw conflict("not_yours", "Sukoon Mart has chosen who delivers this order. Please contact support to change it.");
    if (riderId != null) {
      const d = await t.one("SELECT user_id, vendor_id FROM riders WHERE id=$1 AND is_active FOR SHARE", [riderId]);
      if (!d || (d.vendorId !== vo.vendorId && !(vendorId === undefined && d.vendorId == null))) throw notFound("Delivery person");
      const shop = (await t.one("SELECT store_name FROM vendors WHERE id=$1", [vo.vendorId]))!.storeName;
      await notify(t, { userId: d.userId, side: "rider", orderId: order.id, tag: `ride-${voId}`, title: "New delivery for you", body: `${codeOf(order.id)} from ${shop}`, ring: true });
    }
    if (before) await notify(t, { userId: before.userId, side: "rider", orderId: order.id, tag: `ride-${voId}`, title: "Delivery taken back", body: `${codeOf(order.id)} is no longer yours to deliver` });
    await t.run("UPDATE vendor_orders SET delivery_partner_id=$2 WHERE id=$1", [voId, riderId]);
    // Someone else has to collect it: with a code of their own.
    if (vo.status !== "out_for_delivery") await t.run("UPDATE vendor_orders SET pickup_code=$2, pickup_code_tries=0, handed_at=NULL, pickup_photo=NULL, at_shop_at=NULL WHERE id=$1", [voId, riderId == null ? null : newPickupCode()]);
    if (vo.status !== "out_for_delivery" && vo.pickupPhoto) await t.run("DELETE FROM files WHERE NOT is_public AND name=$1", [vo.pickupPhoto]);
  });
  void flushPush();
}

/* ---------- the rider's own side ---------- */
export async function riderJobs(userId: number) {
  const jobs = await db.many(`SELECT d.id, d.is_active, d.pay_per_delivery, ${DUE} AS pay_due, ${CASH} AS cash, coalesce(v.store_name,'Sukoon Mart') AS works_for FROM riders d LEFT JOIN vendors v ON v.id=d.vendor_id WHERE d.user_id=$1 ORDER BY d.id`, [userId]);
  const { offerDeliveries } = (await db.one("SELECT offer_deliveries FROM settings"))!;
  return { isRider: jobs.some((j) => j.isActive || j.cash !== 0 || j.payDue !== 0), cash: jobs.reduce((a, j) => a + j.cash, 0), payDue: jobs.reduce((a, j) => a + j.payDue, 0), offers: offerDeliveries, jobs };
}
const PAGE = 30;
/** A shop without a place on the map cannot be checked. */
const ARRIVED = "(vo.at_shop_at IS NOT NULL OR s.pickup_meters IS NULL OR v.lat IS NULL OR v.lng IS NULL)";
/** Only what is needed to bring the order. After delivery the customer's address and number are left out. */
export async function riderOrders(userId: number, done: boolean, page: number) {
  const rows = await db.many(
    `SELECT vo.id, vo.status, vo.delivery_problem, vo.created_at, vo.delivered_at, 'SM' || (100000 + o.id) AS code, v.store_name, v.address || ', ' || v.pincode AS store_address, v.lat AS store_lat, v.lng AS store_lng, su.phone AS store_phone,
       ${done ? "NULL" : "o.address"} AS address, ${done ? "''" : "o.note"} AS note, o.slot_start, o.slot_end, CASE WHEN o.payment_method='cod' THEN vo.total ELSE 0 END AS collect_cash,
       s.pickup_check, vo.handed_at IS NOT NULL AS handed, CASE WHEN s.pickup_check AND vo.handed_at IS NULL AND vo.status IN ('accepted','packed') AND ${ARRIVED} THEN vo.pickup_code END AS pickup_code,
       ${ARRIVED} AS arrived, s.pickup_meters,
       (vo.delivery_code IS NOT NULL AND s.delivery_code_enabled) AS needs_code, (SELECT string_agg(i.qty || ' × ' || i.name || ' (' || i.unit || ')', E'\\n' ORDER BY i.id) FROM order_items i WHERE i.vendor_order_id=vo.id) AS items
     FROM vendor_orders vo JOIN riders d ON d.id=vo.delivery_partner_id JOIN orders o ON o.id=vo.order_id JOIN vendors v ON v.id=vo.vendor_id JOIN users su ON su.id=v.owner_user_id CROSS JOIN settings s
     WHERE d.user_id=$1 AND d.is_active AND vo.status IN (${done ? "'delivered','refunded'" : OPEN}) ORDER BY ${done ? "vo.delivered_at DESC" : "o.slot_start NULLS FIRST, vo.id"} LIMIT ${PAGE + 1} OFFSET $2`, [userId, (page - 1) * PAGE]);
  return { items: rows.slice(0, PAGE), hasMore: rows.length > PAGE };
}

/** The app sends this while an order is on the way. Says whether to go on. */
export async function savePlace(userId: number, p: z.infer<typeof placeBody>) {
  const n = await db.run(`INSERT INTO rider_places (user_id, lat, lng) SELECT $1, $2, $3 WHERE EXISTS (SELECT 1 FROM vendor_orders vo JOIN riders d ON d.id=vo.delivery_partner_id WHERE d.user_id=$1 AND d.is_active AND vo.status='out_for_delivery')
    ON CONFLICT (user_id) DO UPDATE SET lat=$2, lng=$3, seen_at=now()`, [userId, p.lat, p.lng]);
  return { active: n > 0 };
}

/** For account deletion: nobody leaves with cash or an order. */
export async function endRiding(t: Db, userId: number) {
  if (await t.one(`SELECT 1 FROM vendor_orders vo JOIN riders d ON d.id=vo.delivery_partner_id WHERE d.user_id=$1 AND vo.status IN (${OPEN})`, [userId])) throw conflict("open_orders", "You still have orders to deliver. Finish them first.");
  if (await t.one(`SELECT 1 FROM riders d WHERE d.user_id=$1 AND ${CASH}<>0`, [userId])) throw conflict("rider_cash", "You still have cash from deliveries. Hand it over first.");
  await t.run("DELETE FROM rider_duty WHERE user_id=$1", [userId]);
  await t.run("UPDATE riders SET is_active=false, name='Deleted' WHERE user_id=$1", [userId]);
}

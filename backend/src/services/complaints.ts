import { z } from "zod";
import { db, tx, type Row } from "../db.js";
import { conflict, f, notFound } from "../lib/http.js";
import { codeOf } from "./orders.js";
import { flushPush, notify } from "./push.js";

/** A customer reports a problem with one shop's part of an order. The shop sees it, and the admin decides. */

export const KINDS = { missing: "Something is missing", wrong: "Wrong product", damaged: "Damaged or spoiled", expired: "Past its use-by date", late: "Late or not delivered", payment: "Problem with the payment", other: "Something else" } as const;
export const complaintBody = z.object({ vendorOrderId: z.coerce.number().int().positive(), kind: z.enum(Object.keys(KINDS) as [keyof typeof KINDS], { error: "Choose what is wrong" }), detail: f.text("What went wrong", 1000) });
const DEFAULT_HOURS = 48; // until the owner fills in the legal pages

/** A payment can also go wrong before the shop has the order, or after it was cancelled. */
const OPEN_TO_REPORT = ["placed", "accepted", "packed", "out_for_delivery", "delivered"], ALSO_FOR_PAYMENT = ["awaiting_payment", "cancelled", "refunded"];
/** The checks before a photo is stored. The unique index still decides when two reports arrive together. */
export async function assertMayComplain(orderId: number, userId: number, vendorOrderId: number, kind: keyof typeof KINDS = "other"): Promise<Row> {
  const vo = await db.one(
    `SELECT vo.*, vo.delivered_at < now() - make_interval(hours => coalesce(s.report_problem_hours, ${DEFAULT_HOURS})) AS too_late, coalesce(s.report_problem_hours, ${DEFAULT_HOURS}) AS hours,
       EXISTS (SELECT 1 FROM complaints c WHERE c.vendor_order_id=vo.id AND c.status='open') AS already, (SELECT count(*) FROM complaints c WHERE c.vendor_order_id=vo.id) AS times
     FROM vendor_orders vo JOIN orders o ON o.id=vo.order_id CROSS JOIN settings s WHERE vo.id=$1 AND o.id=$2 AND o.user_id=$3`, [vendorOrderId, orderId, userId]);
  if (!vo) throw notFound("Order");
  if (![...OPEN_TO_REPORT, ...(kind === "payment" ? ALSO_FOR_PAYMENT : [])].includes(vo.status)) throw conflict("bad_status", "This part of the order is closed. Please contact support.");
  if (vo.already) throw conflict("already_reported", "You have already reported a problem. We will answer it here.");
  if (vo.tooLate) throw conflict("too_late", `Problems can be reported here within ${vo.hours} hours of delivery. Please contact support.`);
  if (vo.times >= 5) throw conflict("too_many", "Please contact support about this order.");
  return vo;
}
export async function complain(vo: Row, userId: number, b: z.infer<typeof complaintBody>, photo: string | null) {
  await tx(async (t) => {
    const added = await t.one("INSERT INTO complaints (vendor_order_id, user_id, kind, detail, photo) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id", [vo.id, userId, b.kind, b.detail, photo]);
    if (!added) throw conflict("already_reported", "You have already reported a problem. We will answer it here.");
    const { shop, owner } = (await t.one("SELECT v.owner_user_id AS shop, (SELECT owner_user_id FROM vendors WHERE is_platform_store) AS owner FROM vendors v WHERE v.id=$1", [vo.vendorId]))!;
    const note = { side: "shop" as const, orderId: vo.orderId, tag: `problem-${added.id}`, title: "A customer has a problem", body: `${codeOf(vo.orderId)}: ${KINDS[b.kind]}` };
    // Only you can look into a payment; the shop has nothing to do with it.
    for (const to of new Set(b.kind === "payment" ? [owner] : [shop, owner])) if (to) await notify(t, { ...note, userId: to });
  });
  void flushPush();
}

export const complaintPhoto = async (id: number, only: { userId?: number; vendorId?: number } = {}): Promise<string> => {
  const c = await db.one("SELECT c.photo FROM complaints c JOIN vendor_orders vo ON vo.id=c.vendor_order_id WHERE c.id=$1 AND ($2::int IS NULL OR c.user_id=$2) AND ($3::int IS NULL OR vo.vendor_id=$3)", [id, only.userId ?? null, only.vendorId ?? null]);
  if (!c?.photo) throw notFound("Photo");
  return c.photo;
};
export const complaintList = (status: string, limit: number, offset: number) => db.many(
  `SELECT c.id, c.kind, c.detail, c.status, c.reply, c.created_at, c.closed_at, c.photo IS NOT NULL AS has_photo, 'SM' || (100000 + vo.order_id) AS order_code, vo.status AS order_status,
     u.name, u.phone, v.store_name, ow.phone AS store_phone
   FROM complaints c JOIN vendor_orders vo ON vo.id=c.vendor_order_id JOIN users u ON u.id=c.user_id JOIN vendors v ON v.id=vo.vendor_id JOIN users ow ON ow.id=v.owner_user_id
   WHERE ($1='' OR c.status=$1) ORDER BY (c.status='open') DESC, CASE WHEN c.status='open' THEN c.id END, c.id DESC LIMIT $2 OFFSET $3`, [status, limit, offset]);
export async function closeComplaint(id: number, status: "solved" | "declined", reply: string) {
  await tx(async (t) => {
    const c = await t.one("UPDATE complaints c SET status=$2, reply=$3, closed_at=now() FROM vendor_orders vo WHERE c.id=$1 AND c.status='open' AND vo.id=c.vendor_order_id RETURNING c.user_id, vo.order_id", [id, status, reply]);
    if (!c) throw notFound("Open problem");
    await notify(t, { userId: c.userId, side: "customer", orderId: c.orderId, tag: `problem-${id}`, title: "Answer to your problem", body: `${codeOf(c.orderId)}: ${reply}` });
  });
  void flushPush();
}

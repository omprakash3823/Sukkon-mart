import { randomInt } from "node:crypto";
import { z } from "zod";
import { db, tx, type Db, type Row } from "../db.js";
import { badRequest, conflict, notFound } from "../lib/http.js";
import { advance, codeOf } from "./orders.js";
import { flushPush, notify } from "./push.js";

/**
 * The goods change hands: the delivery person shows a code, the shop types it in. Then the delivery person adds a photo of the goods,
 * and with that the order is on its way. The code is only shown to the delivery person, so the shop knows it gives the goods to the right one.
 */
const TRIES = 5;
export const newPickupCode = () => String(randomInt(1000, 10_000));
export const handoverBody = z.object({ code: z.string().trim().regex(/^\d{4}$/, "Enter the 4-digit code") });

export async function handOver(voId: number, vendorId: number, code: string) {
  const problem = await tx(async (t) => {
    const ref = await t.one("SELECT order_id FROM vendor_orders WHERE id=$1 AND vendor_id=$2", [voId, vendorId]);
    if (!ref) throw notFound("Order");
    await t.one("SELECT id FROM orders WHERE id=$1 FOR UPDATE", [ref.orderId]); // the same lock as every other change to an order
    const vo = (await t.one("SELECT * FROM vendor_orders WHERE id=$1", [voId]))!;
    if (vo.handedAt) return; // repeated tap
    if (vo.status !== "packed" || !vo.deliveryPartnerId) throw conflict("bad_status", "Pack the order and choose a delivery person first");
    const locked = conflict("code_locked", "Too many wrong codes. Choose the delivery person again to get a new code.");
    if (vo.pickupCodeTries >= TRIES) return locked;
    if (code !== vo.pickupCode) { // returned, not thrown: a throw would undo the count
      await t.run("UPDATE vendor_orders SET pickup_code_tries=pickup_code_tries+1 WHERE id=$1", [voId]);
      const left = TRIES - vo.pickupCodeTries - 1;
      return left ? badRequest("code_wrong", `Wrong pickup code. ${left} ${left === 1 ? "try" : "tries"} left.`) : locked;
    }
    await t.run("UPDATE vendor_orders SET handed_at=now() WHERE id=$1", [voId]);
    const rider = (await t.one("SELECT user_id FROM riders WHERE id=$1", [vo.deliveryPartnerId]))!;
    await notify(t, { userId: rider.userId, side: "rider", orderId: vo.orderId, tag: `ride-${voId}`, title: "The goods are yours to bring", body: `${codeOf(vo.orderId)}: add a photo of the goods and start` });
  });
  void flushPush();
  if (problem) throw problem;
}

const mine = async (t: Db, voId: number, userId: number): Promise<Row> => {
  const vo = await t.one("SELECT vo.* FROM vendor_orders vo JOIN riders d ON d.id=vo.delivery_partner_id WHERE vo.id=$1 AND d.user_id=$2 AND d.is_active", [voId, userId]);
  if (!vo) throw notFound("Order");
  return vo;
};
/** Before a photo is stored. False when the order has left already, after a repeated tap. */
export async function mayStart(voId: number, userId: number): Promise<boolean> {
  const vo = await mine(db, voId, userId);
  if (vo.status === "out_for_delivery") return false;
  if (vo.status !== "packed") throw conflict("bad_status", "The shop is still packing this order.");
  if (!vo.handedAt) throw conflict("pickup_code_needed", "Give the shop your pickup code first");
  return true;
}
export async function startTrip(voId: number, userId: number, photo: string) {
  await tx(async (t) => {
    const vo = await mine(t, voId, userId);
    if (vo.pickupPhoto) await t.run("DELETE FROM files WHERE NOT is_public AND name=$1", [vo.pickupPhoto]); // the start failed the last time
    await t.run("UPDATE vendor_orders SET pickup_photo=$2 WHERE id=$1", [voId, photo]);
  });
  await advance(voId, "out_for_delivery", "rider", undefined, null, userId);
}
export async function pickupPhoto(voId: number, vendorId?: number): Promise<string> {
  const vo = await db.one("SELECT pickup_photo FROM vendor_orders WHERE id=$1 AND ($2::int IS NULL OR vendor_id=$2)", [voId, vendorId ?? null]);
  if (!vo?.pickupPhoto) throw notFound("Photo");
  return vo.pickupPhoto;
}

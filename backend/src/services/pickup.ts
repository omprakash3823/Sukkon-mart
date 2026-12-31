import { randomInt } from "node:crypto";
import { z } from "zod";
import { db, tx, type Db, type Row } from "../db.js";
import { badRequest, conflict, notFound } from "../lib/http.js";
import { addEvent, advance, codeOf, getSettings } from "./orders.js";
import { flushPush, notify } from "./push.js";
import { kmBetween } from "./range.js";

/**
 * The goods change hands: the delivery person shows a code, the shop types it in. Then the delivery person adds a photo of the goods,
 * and with that the order is on its way. The code is only shown to the delivery person, and only at the shop, so the shop knows it gives the goods to the right one.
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
export const arriveBody = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(1e6).default(0), fake: z.boolean().default(false) });
/** The delivery person says they are at the shop. Only then they see the pickup code. */
export async function arrive(voId: number, userId: number, b: z.infer<typeof arriveBody>) {
  const vo = await mine(db, voId, userId), v = (await db.one("SELECT lat, lng FROM vendors WHERE id=$1", [vo.vendorId]))!, { pickupMeters } = await getSettings();
  if (vo.atShopAt || pickupMeters == null || v.lat == null || v.lng == null) return;
  if (!["accepted", "packed"].includes(vo.status)) throw conflict("bad_status", "This order is not waiting at the shop");
  if (b.fake) throw badRequest("fake_place", "This phone uses an app that changes its location. Switch it off and try again.");
  const km = kmBetween(b, { lat: v.lat, lng: v.lng });
  if (km * 1000 > pickupMeters + Math.min(b.accuracy, 100)) // GPS is never exact
    throw badRequest("too_far", km < 1 ? `The shop is ${Math.round(km * 100) * 10} m away. Go there first.` : `The shop is ${km.toFixed(1)} km away. Go there first.`);
  if (b.accuracy > 500) throw badRequest("no_gps", "Your location is not exact enough. Step outside for a moment and try again.");
  await tx(async (t) => {
    if (await t.run("UPDATE vendor_orders SET at_shop_at=now() WHERE id=$1 AND delivery_partner_id=$2 AND at_shop_at IS NULL", [voId, vo.deliveryPartnerId])) await addEvent(t, voId, "rider_at_shop", "rider", `${Math.round(km * 1000)} m from the shop`);
  });
}
export const waiveBody = z.object({ reason: z.string().trim().min(3, "Write why").max(200) });
/** For a phone whose GPS does not work. Written in the order's history. */
export async function waiveArrival(voId: number, reason: string) {
  await tx(async (t) => {
    const ref = await t.one("SELECT order_id FROM vendor_orders WHERE id=$1", [voId]);
    if (!ref) throw notFound("Order");
    await t.one("SELECT id FROM orders WHERE id=$1 FOR UPDATE", [ref.orderId]);
    const vo = (await t.one("SELECT * FROM vendor_orders WHERE id=$1", [voId]))!;
    if (vo.atShopAt) return;
    if (!vo.deliveryPartnerId || !["accepted", "packed"].includes(vo.status)) throw conflict("bad_status", "Choose a delivery person first, before the order leaves the shop");
    await t.run("UPDATE vendor_orders SET at_shop_at=now() WHERE id=$1", [voId]);
    await addEvent(t, voId, "arrival_waived", "admin", reason);
    const rider = (await t.one("SELECT user_id FROM riders WHERE id=$1", [vo.deliveryPartnerId]))!;
    await notify(t, { userId: rider.userId, side: "rider", orderId: vo.orderId, tag: `ride-${voId}`, title: "Your pickup code is ready", body: `${codeOf(vo.orderId)}: Sukoon Mart has let you go on without the location check` });
  });
  void flushPush();
}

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

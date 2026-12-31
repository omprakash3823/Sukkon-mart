import { z } from "zod";
import { db, tx, type Db, type Row } from "../db.js";
import { conflict, notFound } from "../lib/http.js";
import { addEvent, codeOf, getSettings, tellShop } from "./orders.js";
import { newPickupCode } from "./pickup.js";
import { flushPush, notify } from "./push.js";
import { kmBetween, type Point } from "./range.js";
import { savePlace } from "./riders.js";

/**
 * Delivery people who are online are asked about every order near them that nobody brings yet. All of them at once: the first to accept gets it.
 * A shop's own people are only asked about its orders, Sukoon Mart's about those of every shop.
 */
export const dutyBody = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), share: z.boolean().default(false) });

const ONLINE = "y.seen_at > now() - interval '10 minutes'"; // the app reports every few seconds
/** After a failed delivery the shop decides what happens, so those are left out. Orders for later are offered an hour before. */
const WAITING = `vo.status IN ('accepted','packed') AND vo.delivery_partner_id IS NULL AND vo.delivery_problem IS NULL AND (o.slot_start IS NULL OR o.slot_start < now() + interval '1 hour')`;
/** One delivery at a time. An order for much later does not keep them from working now. */
const BUSY = (user: string) => `EXISTS (SELECT 1 FROM vendor_orders b JOIN riders x ON x.id=b.delivery_partner_id JOIN orders bo ON bo.id=b.order_id
  WHERE x.user_id=${user} AND b.status IN ('accepted','packed','out_for_delivery') AND (b.status='out_for_delivery' OR bo.slot_start IS NULL OR bo.slot_start < now() + interval '1 hour'))`;
const tagOf = (voId: number) => `offer-${voId}`;
const point = (r: Row | null | undefined): Point | null => (r?.lat != null && r.lng != null ? { lat: r.lat, lng: r.lng } : null);
const km = (n: number) => (n < 0.95 ? `${Math.max(1, Math.round(n * 10)) * 100} m` : `${n.toFixed(1)} km`);

/** Asks whoever has not been asked yet. Runs when something changes and every minute; asking twice is impossible. Never throws. */
export async function offerAround(): Promise<void> {
  try {
    const s = await getSettings();
    if (!s.offerDeliveries) return;
    const jobs = await db.many(`SELECT vo.id, vo.order_id, vo.vendor_id, o.user_id AS buyer, v.store_name, v.lat, v.lng, o.address FROM vendor_orders vo JOIN orders o ON o.id=vo.order_id JOIN vendors v ON v.id=vo.vendor_id
      WHERE ${WAITING} AND v.lat IS NOT NULL AND v.lng IS NOT NULL ORDER BY vo.id LIMIT 200`);
    if (!jobs.length) return;
    // Someone who works for this shop and for Sukoon Mart is asked as the shop's own.
    const people = await db.many(`SELECT y.user_id, y.lat, y.lng, d.id, d.vendor_id, d.pay_per_delivery FROM rider_duty y JOIN riders d ON d.user_id=y.user_id AND d.is_active JOIN users u ON u.id=y.user_id AND NOT u.is_blocked
      WHERE ${ONLINE} AND NOT ${BUSY("y.user_id")} ORDER BY d.vendor_id NULLS LAST`);
    for (const j of jobs) {
      const asked = new Set<number>([j.buyer]);
      for (const p of people) {
        if (asked.has(p.userId) || (p.vendorId != null && p.vendorId !== j.vendorId)) continue;
        const away = kmBetween(p as unknown as Point, j as unknown as Point), home = point(j.address);
        if (away > s.offerKm) continue;
        asked.add(p.userId);
        await tx(async (t) => {
          if (!(await t.run("INSERT INTO delivery_offers (vendor_order_id, user_id, rider_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [j.id, p.userId, p.id]))) return;
          // Without the house number: a notification stays on phones of people who do not get the order.
          const to = [j.address.area, j.address.city, j.address.pincode].filter(Boolean).join(", ");
          await notify(t, { userId: p.userId, side: "rider", orderId: j.orderId, tag: tagOf(j.id), ring: true, title: `New delivery: ${j.storeName}`,
            body: `Shop ${km(away)} from you. Then ${home ? `${km(kmBetween(j as unknown as Point, home))} ` : ""}to ${to}.${p.payPerDelivery ? ` You earn ₹${p.payPerDelivery / 100}.` : ""}` });
        });
      }
    }
  } catch (e) { console.error("offerAround", e); }
  void flushPush();
}

/** What this person can accept now. The customer's name and number come only after accepting. */
export async function offersFor(userId: number) {
  const rows = await db.many(`SELECT vo.id, 'SM' || (100000 + o.id) AS code, v.store_name, v.address || ', ' || v.pincode AS store_address, v.lat, v.lng, o.address, o.slot_start, o.slot_end, d.pay_per_delivery AS pay, f.created_at,
      CASE WHEN o.payment_method='cod' THEN vo.total ELSE 0 END AS collect_cash, (SELECT sum(qty) FROM order_items i WHERE i.vendor_order_id=vo.id) AS pieces, y.lat AS my_lat, y.lng AS my_lng
    FROM delivery_offers f JOIN rider_duty y ON y.user_id=f.user_id JOIN riders d ON d.id=f.rider_id AND d.is_active JOIN vendor_orders vo ON vo.id=f.vendor_order_id JOIN orders o ON o.id=vo.order_id JOIN vendors v ON v.id=vo.vendor_id CROSS JOIN settings s
    WHERE f.user_id=$1 AND NOT f.declined AND s.offer_deliveries AND ${ONLINE} AND ${WAITING} AND NOT ${BUSY("f.user_id")} ORDER BY f.created_at, vo.id LIMIT 10`, [userId]);
  return rows.map(({ lat, lng, myLat, myLng, address: a, ...r }) => {
    const shop = point({ lat, lng }), home = point(a);
    return { ...r, storeLat: lat, storeLng: lng, homeLat: home?.lat ?? null, homeLng: home?.lng ?? null, bringTo: [a.line1, a.city, a.pincode].filter(Boolean).join(", "),
      shopKm: shop && kmBetween({ lat: myLat, lng: myLng }, shop), homeKm: shop && home && kmBetween(shop, home) };
  });
}

/** The app sends this every few seconds while the person is online. */
export async function onDuty(userId: number, b: z.infer<typeof dutyBody>) {
  const n = await db.run(`INSERT INTO rider_duty (user_id, lat, lng) SELECT $1, $2, $3 WHERE EXISTS (SELECT 1 FROM riders WHERE user_id=$1 AND is_active)
    ON CONFLICT (user_id) DO UPDATE SET lat=$2, lng=$3, seen_at=now()`, [userId, b.lat, b.lng]);
  if (!n) return { online: false, active: false, offers: [] };
  const { active } = b.share ? await savePlace(userId, b) : { active: false };
  await offerAround();
  return { online: true, active, offers: await offersFor(userId) };
}
export const offDuty = (userId: number) => db.run("DELETE FROM rider_duty WHERE user_id=$1", [userId]);

/** Locks the parent order first, like every other change to an order. */
async function lock(t: Db, voId: number): Promise<Row> {
  const ref = await t.one("SELECT order_id FROM vendor_orders WHERE id=$1", [voId]);
  if (!ref) throw notFound("Order");
  await t.one("SELECT id FROM orders WHERE id=$1 FOR UPDATE", [ref.orderId]);
  return (await t.one("SELECT * FROM vendor_orders WHERE id=$1", [voId]))!;
}
export async function acceptOffer(voId: number, userId: number) {
  await tx(async (t) => {
    const vo = await lock(t, voId);
    const d = await t.one("SELECT d.id, d.name FROM delivery_offers f JOIN riders d ON d.id=f.rider_id WHERE f.vendor_order_id=$1 AND f.user_id=$2 AND d.is_active", [voId, userId]);
    if (!d) throw notFound("Delivery");
    if (vo.deliveryPartnerId === d.id) return; // repeated tap
    if (vo.deliveryPartnerId || !["accepted", "packed"].includes(vo.status)) throw conflict("taken", "This delivery is no longer free. Someone else has it, or the shop changed it.");
    await t.one("SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE", [userId]); // two orders accepted at the same moment
    if (await t.one(`SELECT 1 WHERE ${BUSY("$1")}`, [userId])) throw conflict("busy", "Finish the delivery you have first");
    await t.run("UPDATE vendor_orders SET delivery_partner_id=$2, pickup_code=$3, pickup_code_tries=0, handed_at=NULL, pickup_photo=NULL, at_shop_at=NULL WHERE id=$1", [voId, d.id, newPickupCode()]);
    await addEvent(t, voId, "rider_accepted", "rider", d.name);
    await t.run("DELETE FROM notifications WHERE tag=$1 AND side='rider'", [tagOf(voId)]); // no news any more, for nobody
    await tellShop(t, vo, "Delivery person found", `${d.name} is coming to collect it`);
  });
  void flushPush();
}
export async function declineOffer(voId: number, userId: number) {
  await db.run("UPDATE delivery_offers SET declined=true WHERE vendor_order_id=$1 AND user_id=$2", [voId, userId]);
  await db.run("DELETE FROM notifications WHERE tag=$1 AND side='rider' AND user_id=$2", [tagOf(voId), userId]);
}
/** Something came up before the goods were collected. Everybody else near is asked again. */
export async function giveBack(voId: number, userId: number) {
  await tx(async (t) => {
    const vo = await lock(t, voId), d = await t.one("SELECT id, name FROM riders WHERE id=$1 AND user_id=$2 AND is_active", [vo.deliveryPartnerId, userId]);
    if (!d) throw notFound("Order");
    if (!["accepted", "packed"].includes(vo.status) || vo.handedAt) throw conflict("has_goods", "You already have the goods. Bring them, or press Could not deliver.");
    await t.run("UPDATE vendor_orders SET delivery_partner_id=NULL, pickup_code=NULL, pickup_code_tries=0, at_shop_at=NULL WHERE id=$1", [voId]);
    await t.run("DELETE FROM delivery_offers WHERE vendor_order_id=$1 AND NOT declined", [voId]);
    await t.run("INSERT INTO delivery_offers (vendor_order_id, user_id, rider_id, declined) VALUES ($1,$2,$3,true) ON CONFLICT (vendor_order_id, user_id) DO UPDATE SET declined=true", [voId, userId, d.id]);
    await addEvent(t, voId, "rider_gave_back", "rider", d.name);
    await tellShop(t, vo, "The delivery person cannot come", `${d.name} gave it back. Choose someone, or wait for another to accept`, true);
  });
  await offerAround();
}

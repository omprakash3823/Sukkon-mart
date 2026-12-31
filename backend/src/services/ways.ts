import { db } from "../db.js";
import { badRequest, notFound } from "../lib/http.js";

/**
 * The road from the delivery person to where they go next, and how long it takes in today's traffic, from Google's Routes API.
 * Google's terms: it may only be shown on a Google map, so the app asks for it only when it has one, and it must not be stored, so it is asked for each time.
 * Every question costs a little, so apps ask about once a minute and ASK_AGAIN_MS stops anything faster.
 */

type Point = { lat: number; lng: number };
/** `line` is Google's encoded polyline. */
export type Way = { id: number; seconds: number; meters: number; line: string };
const ASK_AGAIN_MS = 15_000;

const key = async (): Promise<string | null> => (await db.one("SELECT api_key FROM maps_settings WHERE id=1"))?.apiKey ?? null;
export const mapsStatus = async () => ({ configured: !!(await key()) });

async function ask(apiKey: string, from: Point, to: Point): Promise<Omit<Way, "id"> | null> {
  const at = (p: Point) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
  const r = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST", signal: AbortSignal.timeout(8_000),
    headers: { "content-type": "application/json", "x-goog-api-key": apiKey, "x-goog-fieldmask": "routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline" },
    // DRIVE, because Google charges more for TWO_WHEELER and still calls it a trial.
    body: JSON.stringify({ origin: at(from), destination: at(to), travelMode: "DRIVE", routingPreference: "TRAFFIC_AWARE" }),
  });
  const b = (await r.json().catch(() => null)) as any;
  if (!r.ok) throw new Error(String(b?.error?.message ?? `Google answered ${r.status}`).slice(0, 250));
  const way = b?.routes?.[0], seconds = parseInt(way?.duration, 10);
  return way?.polyline?.encodedPolyline && Number.isFinite(seconds) ? { seconds, meters: way.distanceMeters ?? 0, line: way.polyline.encodedPolyline } : null;
}

const asked = new Map<string, number>();
/** Nothing is better than an error here: the map then shows a straight line. */
async function find(who: string, id: number, from: Point, to: Point): Promise<Way | null> {
  const now = Date.now(), last = asked.get(`${who}:${id}`);
  if (last && now - last < ASK_AGAIN_MS) return null;
  const apiKey = await key();
  if (!apiKey) return null;
  if (asked.size > 5_000) for (const [k, t] of asked) if (now - t > ASK_AGAIN_MS) asked.delete(k);
  asked.set(`${who}:${id}`, now);
  try { const way = await ask(apiKey, from, to); return way && { id, ...way }; }
  catch (e) { console.error("no route from Google:", (e as Error).message); return null; }
}

/** For the customer: every part of the order that is on its way and whose delivery person shows where they are. */
export async function waysToCustomer(orderId: number, userId: number): Promise<{ items: Way[] }> {
  if (!(await db.one("SELECT 1 FROM orders WHERE id=$1 AND user_id=$2", [orderId, userId]))) throw notFound("Order");
  const rows = await db.many(
    `SELECT vo.id, w.lat, w.lng, o.address FROM orders o JOIN vendor_orders vo ON vo.order_id=o.id JOIN riders d ON d.id=vo.delivery_partner_id JOIN rider_places w ON w.user_id=d.user_id
     WHERE o.id=$1 AND vo.status='out_for_delivery' AND w.seen_at > now() - interval '15 minutes' ORDER BY vo.id`, [orderId]);
  const ways = await Promise.all(rows.filter((r) => r.address?.lat != null && r.address?.lng != null).map((r) => find("customer", r.id, { lat: r.lat, lng: r.lng }, r.address)));
  return { items: ways.filter((w) => w != null) };
}

/** For the delivery person: from their phone to the shop, or to the customer once they have the goods. */
export async function wayForRider(voId: number, userId: number, from: Point): Promise<{ items: Way[] }> {
  const o = await db.one(
    `SELECT vo.status, o.address, v.lat, v.lng FROM vendor_orders vo JOIN riders d ON d.id=vo.delivery_partner_id JOIN orders o ON o.id=vo.order_id JOIN vendors v ON v.id=vo.vendor_id
     WHERE vo.id=$1 AND d.user_id=$2 AND d.is_active AND vo.status IN ('accepted','packed','out_for_delivery')`, [voId, userId]);
  if (!o) throw notFound("Order");
  const to = o.status === "out_for_delivery" ? o.address : o;
  // The next stop changes when they have the goods, and that must not wait.
  const way = to?.lat != null && to?.lng != null ? await find(o.status === "out_for_delivery" ? "rider" : "collect", voId, from, to) : null;
  return { items: way ? [way] : [] };
}

/** Tries the key on a short road in Delhi before saving it. An empty key turns it off. */
export async function saveMaps(apiKey: string): Promise<void> {
  const changed = () => db.run("UPDATE settings SET legal_changed_at=now()"); // the privacy policy names Google Maps only while it is used
  if (!apiKey) { if (await db.run("DELETE FROM maps_settings")) await changed(); return; }
  try { await ask(apiKey, { lat: 28.6315, lng: 77.2167 }, { lat: 28.6129, lng: 77.2295 }); }
  catch (e) { throw badRequest("maps_failed", `Google did not accept this key: ${(e as Error).message}`); }
  if (!(await key())) await changed();
  await db.run("INSERT INTO maps_settings (api_key) VALUES ($1) ON CONFLICT (id) DO UPDATE SET api_key=$1, updated_at=now()", [apiKey]);
}

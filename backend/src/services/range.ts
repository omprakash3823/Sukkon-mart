import { db, tx, type Db, type Row } from "../db.js";
import { addedTax, isGstin, shopState, stateFromPincode } from "../lib/gst.js";
import { badRequest, conflict, notFound } from "../lib/http.js";
import { PINCODES, type Pincode } from "../lib/pincodes.js";

/** Where the customer is, when their phone told us. */
export type Point = { lat: number; lng: number };
const pointOf = (r: { lat?: number | null; lng?: number | null } | null | undefined): Point | null => r?.lat != null && r.lng != null ? { lat: r.lat, lng: r.lng } : null;

/** Straight-line distance; the road is always longer. */
export function kmBetween(a: Point, b: Point): number {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(x)));
}
/** A saved location this far from its pincode was taken somewhere else, e.g. when ordering for family. */
const WRONG_PLACE_KM = 25;

const SHOPS = "SELECT v.*, (SELECT km FROM range_requests WHERE vendor_id=v.id AND status='active') AS extra_km FROM vendors v";
const limitKm = (v: Row, maxRadiusKm: number) => Math.max(maxRadiusKm, v.extraKm ?? 0);
const reachKm = (v: Row, maxRadiusKm: number) => Math.min(v.deliveryKm, limitKm(v, maxRadiusKm));

/** Only a shop with a regular GSTIN may sell into another state. */
function otherState(v: Row, area: Row): boolean {
  const from = shopState(v as { gstin: string }), to = area.stateCode || stateFromPincode(area.pincode);
  return !!from && !!to && from !== to && !(isGstin(v.gstin) && v.gstScheme === "regular");
}
/** Until someone sets the exact place of a shop or an area, the middle of its pincode has to do. */
const placeOf = (r: Row): Point | null => pointOf(r as Point) ?? pointOf(PINCODES.get(r.pincode));

/** Where the goods go: the customer's exact place, or the middle of the area when that is not known or was clearly taken somewhere else. */
function target(area: Row, customer: Point | null): { exact: Point | null; to: Point | null } {
  const centre = placeOf(area), exact = customer && !(centre && kmBetween(customer, centre) > WRONG_PLACE_KM) ? customer : null;
  return { exact, to: exact ?? centre };
}
/** The single definition of where a shop delivers. Your own store follows the same rule, with its own distance from the settings (null = no limit). */
function delivers(v: Row, area: Row, s: Row, customer: Point | null = null): boolean {
  if (otherState(v, area)) return false;
  if (v.isPlatformStore && s.ownRadiusKm == null) return true;
  const shop = placeOf(v), { exact, to } = target(area, customer);
  if (!shop || (!exact && v.pincode === area.pincode)) return v.pincode === area.pincode;
  return !!to && kmBetween(shop, to) <= (v.isPlatformStore ? s.ownRadiusKm : reachKm(v, s.maxRadiusKm));
}
const settingsOf = async (t: Db): Promise<Row> => (await t.one("SELECT * FROM settings WHERE id=1"))!;
const maxRadius = async (t: Db): Promise<number> => (await settingsOf(t)).maxRadiusKm;

/** An area nobody added, priced from the settings. Its id is the pincode, which no saved area comes near. */
const autoArea = (p: Pincode, s: Row): Row => ({
  id: Number(p.pincode), name: p.name, city: p.city, pincode: p.pincode, lat: p.lat, lng: p.lng, stateCode: null, isActive: true, auto: true,
  deliveryFee: s.autoDeliveryFee, freeAbove: s.autoFreeAbove, minOrder: s.autoMinOrder, etaMinutes: s.autoEtaMinutes,
});
/** Where the state of a pincode is unclear the bill cannot be made, so those have to be added by hand. */
const canOpen = (pincode: string) => stateFromPincode(pincode) !== null;

/** The area of a pincode and the approved shops that deliver to this customer, nearest first. No area: we don't deliver there. */
export async function serve(pincode: string, customer: Point | null, t: Db = db): Promise<{ area: Row | null; shops: number[] }> {
  const none = { area: null, shops: [] }, s = await settingsOf(t), saved = await t.one("SELECT * FROM delivery_areas WHERE pincode=$1", [pincode]);
  if (saved && !saved.isActive) return none;
  const known = PINCODES.get(pincode), area = saved ?? (s.autoAreas && known && canOpen(pincode) ? autoArea(known, s) : null);
  if (!area) return none;
  const { to } = target(area, customer);
  const shops = (await t.many(`${SHOPS} WHERE v.status='approved'`)).filter((v) => delivers(v, area, s, customer))
    .map((v) => { const at = placeOf(v); return { id: v.id as number, km: at && to ? kmBetween(at, to) : Infinity }; }).sort((a, b) => (a.km === b.km ? a.id - b.id : a.km - b.km)).map((v) => v.id);
  return shops.length ? { area, shops } : none;
}

/** Every area these shops reach, nearest first, with the shops of each. */
function areasOf(shops: Row[], saved: Row[], s: Row): { area: Row; shops: Row[] }[] {
  const from = shops.map((v) => ({ v, at: placeOf(v), km: v.isPlatformStore ? s.ownRadiusKm ?? Infinity : reachKm(v, s.maxRadiusKm) }));
  const found: { area: Row; shops: Row[]; km: number }[] = [];
  const add = (area: Row, near: typeof from) => {
    const by = near.filter(({ v }) => delivers(v, area, s)), to = placeOf(area);
    if (by.length) found.push({ area, shops: by.map(({ v }) => v), km: Math.min(...by.map(({ at }) => (at && to ? kmBetween(at, to) : 0))) });
  };
  for (const a of saved) if (a.isActive) add(a, from);
  if (s.autoAreas) {
    const taken = new Set(saved.map((a) => a.pincode));
    for (const p of PINCODES.values()) {
      // A cheap test first: one degree of latitude is about 111 km.
      const near = from.filter(({ v, at, km }) => v.pincode === p.pincode || (at && Math.abs(at.lat - p.lat) * 111 <= km));
      if (near.length && !taken.has(p.pincode) && canOpen(p.pincode)) add(autoArea(p, s), near);
    }
  }
  return found.sort((a, b) => a.km - b.km);
}
const savedAreas = () => db.many("SELECT * FROM delivery_areas ORDER BY city, name");
const LISTED = 30;
/** For the customer's list of places: the nearest ones. Any other pincode can still be typed. */
export async function areaList() {
  const s = await settingsOf(db), shops = await db.many(`${SHOPS} WHERE v.status='approved'`);
  return areasOf(shops, await savedAreas(), s).slice(0, LISTED).map(({ area: a }) => ({ id: a.id, name: a.name, city: a.city, pincode: a.pincode, etaMinutes: a.etaMinutes }));
}
/** For the admin: the saved areas, with how many approved shops reach each. */
export async function withShopCounts(): Promise<Row[]> {
  const s = await settingsOf(db), shops = await db.many(`${SHOPS} WHERE v.status='approved'`);
  return (await savedAreas()).map((a) => ({ ...a, vendors: shops.filter((v) => delivers(v, a, s)).length }));
}
/** Adds to each shop how far it goes and which areas that covers. */
export async function withReach(vendors: Row[]): Promise<Row[]> {
  const s = await settingsOf(db), saved = await savedAreas(), max = s.maxRadiusKm;
  const extra = new Map((await db.many("SELECT * FROM range_requests WHERE status='active' AND vendor_id = ANY($1)", [vendors.map((v) => v.id)])).map((r) => [r.vendorId, r]));
  return vendors.map((row) => {
    const active = extra.get(row.id), v: Row = { ...row, extraKm: active?.km }, areas = areasOf([v], saved, s);
    return {
      ...v, freeKm: max, limitKm: limitKm(v, max), reachKm: reachKm(v, max), rangeId: active?.id ?? null, rangeFee: active?.monthlyFee ?? 0,
      areas: areas.slice(0, LISTED).map(({ area: a }) => ({ name: a.name, pincode: a.pincode })), areaCount: areas.length,
      otherStateAreas: v.isPlatformStore ? saved.filter((a) => a.isActive && otherState(v, a)).length : 0,
    };
  });
}

/* ---------- asking for a longer distance ---------- */
/** GST on the charge, as on commission: only if you are registered, and never to yourself. */
async function gstRate(t: Db, vendorId: number): Promise<number | null> {
  const r = (await t.one("SELECT s.business_gstin, s.commission_gst_bps, v.gstin FROM settings s, vendors v WHERE s.id=1 AND v.id=$1", [vendorId]))!;
  return r.businessGstin && r.businessGstin !== r.gstin ? r.commissionGstBps : null;
}
const NEXT_CHARGE = `(SELECT to_char(min(d), 'YYYY-MM-DD') FROM (SELECT (r.started_on + make_interval(months => n))::date AS d FROM generate_series(0, 1200) n) x
  WHERE NOT EXISTS (SELECT 1 FROM vendor_ledger l WHERE l.range_id=r.id AND l.range_from=x.d))`;

/** What the shop sees about its distance: the running permission, and the last thing it asked for. */
export async function rangeOf(vendorId: number) {
  const gst = await gstRate(db, vendorId);
  const show = (r: Row | undefined) => r && { id: r.id, km: r.km, status: r.status, monthlyFee: r.monthlyFee, monthlyGst: addedTax(r.monthlyFee, gst ?? 0), note: r.note, nextChargeOn: r.nextChargeOn ?? null };
  const active = await db.one(`SELECT r.*, CASE WHEN monthly_fee > 0 THEN ${NEXT_CHARGE} END AS next_charge_on FROM range_requests r WHERE vendor_id=$1 AND status='active'`, [vendorId]);
  const last = await db.one("SELECT * FROM range_requests WHERE vendor_id=$1 ORDER BY id DESC LIMIT 1", [vendorId]);
  return { active: show(active) ?? null, request: (last && ["pending", "offered", "rejected"].includes(last.status) && show(last)) || null };
}
export async function setDeliveryKm(vendorId: number, km: number) {
  const v = (await db.one(`${SHOPS} WHERE v.id=$1`, [vendorId]))!, max = await maxRadius(db);
  if (km > limitKm(v, max)) throw badRequest("too_far", `You can deliver up to ${limitKm(v, max)} km. Apply for a longer distance first.`);
  await db.run("UPDATE vendors SET delivery_km=$2 WHERE id=$1", [vendorId, km]);
}
export const rangeList = (status: string, limit: number, offset: number) => db.many(
  `SELECT r.*, v.store_name, v.address, v.pincode, v.lat, v.lng, u.phone FROM range_requests r JOIN vendors v ON v.id=r.vendor_id JOIN users u ON u.id=v.owner_user_id
   WHERE ($1='' OR r.status=$1) ORDER BY (r.status='pending') DESC, r.id DESC LIMIT $2 OFFSET $3`, [status, limit, offset]);

export async function applyForRange(vendorId: number, km: number, reason: string) {
  await tx(async (t) => {
    const v = (await t.one("SELECT * FROM vendors WHERE id=$1 FOR UPDATE", [vendorId]))!, max = await maxRadius(t);
    if (v.isPlatformStore) throw conflict("no_limit", "Your store already delivers everywhere");
    if (!pointOf(v)) throw badRequest("no_location", "Add your shop's location first: Edit shop details > Use my current location");
    if (km <= max) throw badRequest("within_limit", `You can already deliver up to ${max} km without asking`);
    if (await t.one("SELECT 1 FROM range_requests WHERE vendor_id=$1 AND status='active' AND km=$2", [vendorId, km])) throw conflict("same_range", `You already deliver up to ${km} km`);
    if (await t.one("SELECT 1 FROM range_requests WHERE vendor_id=$1 AND status IN ('pending','offered')", [vendorId])) throw conflict("already_applied", "You have already applied. Cancel that request first.");
    await t.run("INSERT INTO range_requests (vendor_id, km, reason) VALUES ($1,$2,$3)", [vendorId, km, reason]);
  });
}
/** Locks the shop first, then the request, so a shop's requests change one at a time. */
async function lock(t: Db, id: number, vendorId?: number): Promise<Row> {
  const ref = await t.one("SELECT vendor_id FROM range_requests WHERE id=$1", [id]);
  if (!ref || (vendorId !== undefined && ref.vendorId !== vendorId)) throw notFound("Request");
  await t.one("SELECT id FROM vendors WHERE id=$1 FOR UPDATE", [ref.vendorId]);
  return (await t.one("SELECT * FROM range_requests WHERE id=$1", [id]))!;
}
async function activate(t: Db, r: Row) {
  await endActive(t, r.vendorId, "Replaced by a new distance");
  await t.run("UPDATE range_requests SET status='active', started_on=(now() AT TIME ZONE 'Asia/Kolkata')::date WHERE id=$1", [r.id]);
  await t.run("UPDATE vendors SET delivery_km=$2 WHERE id=$1", [r.vendorId, r.km]);
  await charge(t, r.id);
}
/** The admin's yes. With a charge, the shop has to agree to it before anything is taken. */
export async function approveRange(id: number, km: number, monthlyFee: number) {
  await tx(async (t) => {
    const r = await lock(t, id);
    if (!["pending", "offered"].includes(r.status)) throw conflict("decided", "This request has already been decided");
    if (km <= (await maxRadius(t))) throw badRequest("within_limit", "Every shop may already deliver that far. Enter a longer distance.");
    await t.run("UPDATE range_requests SET km=$2, monthly_fee=$3, status='offered' WHERE id=$1", [id, km, monthlyFee]);
    if (!monthlyFee) await activate(t, { ...r, km });
  });
}
export async function rejectRange(id: number, note: string) {
  await tx(async (t) => {
    if (!["pending", "offered"].includes((await lock(t, id)).status)) throw conflict("decided", "This request has already been decided");
    await t.run("UPDATE range_requests SET status='rejected', note=$2 WHERE id=$1", [id, note]);
  });
}
/** `monthlyFee` and `km` are what the shop saw, so it never agrees to something else. */
export async function acceptRange(id: number, vendorId: number, km: number, monthlyFee: number) {
  await tx(async (t) => {
    const r = await lock(t, id, vendorId);
    if (r.status === "active") return; // repeated tap
    if (r.status !== "offered" || r.monthlyFee !== monthlyFee || r.km !== km) throw conflict("changed", "This offer has changed. Please check it again.");
    await activate(t, r);
  });
}
/** Withdraws a request, or stops a running permission. Months already charged are not returned. */
export async function stopRange(id: number, note: string, vendorId?: number) {
  await tx(async (t) => {
    const r = await lock(t, id, vendorId);
    if (r.status === "active") await endActive(t, r.vendorId, note);
    else if (["pending", "offered"].includes(r.status)) await t.run("UPDATE range_requests SET status='withdrawn', ended_at=now() WHERE id=$1", [id]);
  });
}
/** The caller holds the lock on the shop. */
export async function endActive(t: Db, vendorId: number, note: string) {
  const r = await t.one("SELECT id FROM range_requests WHERE vendor_id=$1 AND status='active'", [vendorId]);
  if (!r) return;
  await charge(t, r.id); // a free server may have slept through a due day
  await t.run("UPDATE range_requests SET status='ended', ended_at=now(), note=$2 WHERE id=$1", [r.id, note]);
}

/** Books every month that has begun and is not booked yet. */
async function charge(t: Db, id: number) {
  const r = (await t.one("SELECT * FROM range_requests WHERE id=$1", [id]))!;
  if (r.status !== "active" || !r.monthlyFee) return;
  const bps = await gstRate(t, r.vendorId), gst = addedTax(r.monthlyFee, bps ?? 0);
  const due = await t.many(
    `SELECT to_char(d,'YYYY-MM-DD') AS day, to_char(d,'DD Mon YYYY') AS from_day, to_char(till,'DD Mon YYYY') AS till FROM (
       SELECT (r.started_on + make_interval(months => n))::date AS d, (r.started_on + make_interval(months => n + 1))::date - 1 AS till FROM range_requests r, generate_series(0, 1200) n WHERE r.id=$1) x
     WHERE d <= (now() AT TIME ZONE 'Asia/Kolkata')::date AND NOT EXISTS (SELECT 1 FROM vendor_ledger WHERE range_id=$1 AND range_from=d) ORDER BY d`, [id]);
  for (const m of due) for (const [type, amount] of [["range_fee", r.monthlyFee], ["range_fee_gst", gst]] as const)
    if (amount) await t.run("INSERT INTO vendor_ledger (vendor_id, type, amount, note, range_id, range_from, gst_bps) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [r.vendorId, type, -amount, `${r.km} km, ${m.fromDay} to ${m.till}`, id, m.day, bps]);
}
/** Safe to run as often as you like, also on two servers. */
export async function chargeRanges() {
  for (const { id } of await db.many("SELECT id FROM range_requests WHERE status='active' AND monthly_fee > 0 ORDER BY id"))
    await tx(async (t) => { await lock(t, id); await charge(t, id); });
}

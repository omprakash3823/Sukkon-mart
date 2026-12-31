import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { db, tx, type Row } from "../db.js";
import { ApiError, badRequest, conflict, f, notFound } from "../lib/http.js";
import { hashPassword, passwordMatches, sessionHash } from "./auth.js";

export const ROLES = ["owner", "orders", "accounts"] as const;
export type Role = (typeof ROLES)[number];

/* ---------- who may do what ---------- */
/** What staff may use. Everything that is not listed here is for owners only, so a new route is closed until someone opens it. */
const ALLOWED: Record<Exclude<Role, "owner">, RegExp[]> = {
  orders: [
    /^GET \/(orders|customers|products|categories|settings)$/, /^POST \/orders\/\d+\/invoice$/, /^POST \/vendor-orders\/\d+\/(status|cancel|remove-items|failed)$/,
    /^GET \/problems$/, /^GET \/problems\/\d+\/photo$/, /^POST \/problems\/\d+\/close$/,
    /^(PUT|DELETE) \/products\/\d+$/, /^POST \/products\/\d+\/block$/, /^POST \/(categories|uploads)$/, /^(PUT|DELETE) \/categories\/\d+$/,
    /^GET \/(riders|returns|reviews|banners)$/, /^GET \/returns\/\d+\/photo$/, /^POST \/returns\/\d+\/(approve|collect|replace|decline)$/, /^POST \/vendor-orders\/\d+\/rider$/,
    /^POST \/reviews\/\d+\/hide$/, /^POST \/banners$/, /^(PUT|DELETE) \/banners\/\d+$/,
  ],
  accounts: [
    /^GET \/(orders|payments|refunds|vendors|gst|einvoices|commission-bills)$/, /^POST \/orders\/\d+\/invoice$/, /^POST \/vendor-orders\/\d+\/refund$/,
    /^GET \/payments\/\d+\/screenshot$/, /^POST \/payments\/\d+\/review$/, /^POST \/refunds\/\d+\/(resolve|online)$/, /^GET \/problems$/, /^GET \/problems\/\d+\/photo$/, /^POST \/problems\/\d+\/close$/,
    /^GET \/vendors\/\d+\/ledger$/, /^POST \/vendors\/\d+\/settle$/, /^POST \/(gst\/export|einvoices\/file|einvoices\/numbers)$/, /^POST \/commission-bills\/\d+\/link$/,
    /^GET \/(riders|returns)$/, /^POST \/riders\/\d+\/(cash|pay)$/, /^GET \/returns\/\d+\/photo$/, /^POST \/returns\/\d+\/(refund|decline)$/,
  ],
};
const EVERYONE = /^(GET \/me|POST \/password|POST \/logout)$/;

const routeOf = (req: Request) => `${req.method === "HEAD" ? "GET" : req.method} ${req.path.replace(/\/+$/, "").toLowerCase()}`;
export function requireRole(req: Request, res: Response, next: NextFunction) {
  const { role, mustChangePassword } = res.locals.admin as { role: Role; mustChangePassword: boolean }, route = routeOf(req);
  if (EVERYONE.test(route)) return next();
  if (mustChangePassword) throw new ApiError(403, "change_password", "Choose your own password first");
  if (role !== "owner" && route !== "GET /dashboard" && !ALLOWED[role].some((r) => r.test(route))) throw new ApiError(403, "not_allowed", "Your login is not allowed to do this. Ask the owner.");
  next();
}

/* ---------- the record of changes ---------- */
const QUIET = /\/(invoice|link|connect|uploads|reach)$/; // these change nothing worth recording
const SECRET = /^current$|password|secret|serviceaccount|googleservices|authkey|apikey/i;
const clean = (v: any): any => v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET.test(k) ? "(hidden)" : clean(x)])) : typeof v === "string" && v.length > 300 ? `${v.slice(0, 300)}…` : v;

/** Only what is different, as [old, new]. */
export function changes(old: Row, now: Row): Row {
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  return Object.fromEntries(Object.keys(now).filter((k) => k !== "updatedAt" && k !== "legalChangedAt" && k in old && !same(old[k], now[k])).map((k) => [k, [old[k] ?? null, now[k] ?? null]]));
}
/** The rows whose old and new values are compared by themselves. */
const EDITED: Record<string, string> = { vendors: "vendors", products: "products", categories: "categories", areas: "delivery_areas", settings: "settings", legal: "settings", staff: "admins", coupons: "coupons", banners: "banners", slots: "delivery_slots" };
const rowOf = async (kind: string, id: number): Promise<Row | null> => {
  const row = EDITED[kind] && await db.one(`SELECT * FROM ${EDITED[kind]} WHERE id=$1`, [id]);
  if (!row) return null;
  const { passwordHash: _p, lastLoginAt: _l, ...rest } = row;
  return rest;
};
/** Customers are left out on purpose: this record cannot be emptied when someone deletes their account, so it only holds their number. */
const NAME: Record<string, string> = {
  "vendor-orders": "SELECT 'SM' || (100000 + order_id) || ' ' || v.store_name AS n FROM vendor_orders vo JOIN vendors v ON v.id=vo.vendor_id WHERE vo.id=$1",
  payments: "SELECT 'SM' || (100000 + order_id) AS n FROM payments WHERE id=$1",
  refunds: "SELECT 'SM' || (100000 + vo.order_id) || ', ₹' || r.amount/100.0 AS n FROM refunds r JOIN vendor_orders vo ON vo.id=r.vendor_order_id WHERE r.id=$1",
  vendors: "SELECT store_name AS n FROM vendors WHERE id=$1", products: "SELECT name AS n FROM products WHERE id=$1", categories: "SELECT name AS n FROM categories WHERE id=$1",
  areas: "SELECT name || ' ' || pincode AS n FROM delivery_areas WHERE id=$1", staff: "SELECT username AS n FROM admins WHERE id=$1",
  problems: "SELECT 'SM' || (100000 + vo.order_id) || ' ' || v.store_name AS n FROM complaints c JOIN vendor_orders vo ON vo.id=c.vendor_order_id JOIN vendors v ON v.id=vo.vendor_id WHERE c.id=$1",
  coupons: "SELECT code AS n FROM coupons WHERE id=$1", banners: "SELECT title AS n FROM banners WHERE id=$1", slots: "SELECT to_char(start_time,'HH24:MI') || '-' || to_char(end_time,'HH24:MI') AS n FROM delivery_slots WHERE id=$1",
  reviews: "SELECT p.name AS n FROM reviews r JOIN products p ON p.id=r.group_id WHERE r.id=$1", riders: "SELECT 'Delivery person #' || id AS n FROM riders WHERE id=$1",
  returns: "SELECT 'SM' || (100000 + vo.order_id) || ' ' || v.store_name AS n FROM returns r JOIN vendor_orders vo ON vo.id=r.vendor_order_id JOIN vendors v ON v.id=vo.vendor_id WHERE r.id=$1",
  ranges: "SELECT v.store_name AS n FROM range_requests r JOIN vendors v ON v.id=r.vendor_id WHERE r.id=$1",
};
export const record = (adminId: number, action: string, target = "", detail: Row = {}) =>
  db.run("INSERT INTO admin_log (admin_id, action, target, detail) VALUES ($1,$2,$3,$4)", [adminId, action, target, JSON.stringify(detail)]);

/** Records every successful change, also of routes added later, before the answer goes out. */
export async function recordChanges(req: Request, res: Response, next: NextFunction) {
  if (req.method === "GET" || req.method === "HEAD" || QUIET.test(req.path) || req.path === "/logout") return next();
  const [, kind = "", idText] = req.path.split("/"), isId = /^\d{1,9}$/.test(idText ?? ""), id = kind === "settings" || kind === "legal" ? 1 : isId ? Number(idText) : 0;
  const old = id ? await rowOf(kind, id) : null;
  const target = isId ? (NAME[kind] && (await db.one(NAME[kind], [id]))?.n) || `#${id}` : "";
  const answer = res.json.bind(res);
  res.json = (body: any) => {
    if (res.statusCode >= 400) return answer(body);
    void (async () => {
      const now = req.method === "PUT" && old ? await rowOf(kind, id) : null;
      const detail = now ? changes(old!, now) : /\/password$|^\/customers\/\d+\/email$|^\/push\/test$|^\/sms\/test$|^\/mail\/test$/i.test(req.path) ? {} : clean(req.body ?? {});
      if (now && !Object.keys(detail).length) return; // saved without changing anything
      await record(res.locals.admin.id, `${req.method} ${req.path.toLowerCase().replace(/\/\d+(?=\/|$)/, "/:id")}`, target || String(req.body?.name ?? req.body?.username ?? ""), detail);
    })().catch((e) => console.error("admin_log", e)).finally(() => answer(body)); // the change itself is already done, so it is still answered
    return res;
  };
  next();
}
export const logList = (staffId: number | null, limit: number, offset: number) => db.many(
  `SELECT l.id, l.action, l.target, l.detail::text AS detail, l.created_at, a.username, a.name FROM admin_log l JOIN admins a ON a.id=l.admin_id
   WHERE ($1::int IS NULL OR l.admin_id=$1) ORDER BY l.id DESC LIMIT $2 OFFSET $3`, [staffId, limit, offset]);

/* ---------- logins ---------- */
export const PUBLIC = "id, username, name, role, is_active, must_change_password, last_login_at, created_at";
const username = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/, "A username has 3 to 40 letters or digits, without spaces");
export const newStaff = z.object({ username, name: f.text("Name", 80), role: z.enum(ROLES), password: f.password });
export const editStaff = z.object({ name: f.text("Name", 80), role: z.enum(ROLES), isActive: z.boolean() });

export const staffList = () => db.many(`SELECT ${PUBLIC} FROM admins ORDER BY is_active DESC, id`);
export async function addStaff(b: z.infer<typeof newStaff>) {
  const row = await db.one(`INSERT INTO admins (username, name, role, password_hash, must_change_password) VALUES ($1,$2,$3,$4,true) ON CONFLICT (lower(username)) DO NOTHING RETURNING ${PUBLIC}`,
    [b.username, b.name, b.role, hashPassword(b.password)]);
  if (!row) throw conflict("username_used", "This username is already used");
  return row;
}
/** Logins are switched off, never deleted: the record of changes points at them. */
export async function updateStaff(id: number, me: number, b: z.infer<typeof editStaff>) {
  return tx(async (t) => {
    await t.many("SELECT id FROM admins ORDER BY id FOR UPDATE"); // two owners cannot remove each other at the same moment
    const old = await t.one("SELECT role, is_active FROM admins WHERE id=$1", [id]);
    if (!old) throw notFound("Login");
    if (id === me && (b.role !== old.role || !b.isActive)) throw badRequest("yourself", "You cannot change your own role or switch off your own login. Ask another owner.");
    const row = (await t.one(`UPDATE admins SET name=$2, role=$3, is_active=$4 WHERE id=$1 RETURNING ${PUBLIC}`, [id, b.name, b.role, b.isActive]))!;
    if (!(await t.one("SELECT 1 FROM admins WHERE role='owner' AND is_active"))) throw badRequest("last_owner", "At least one owner must stay active");
    if (!b.isActive) await t.run("DELETE FROM sessions WHERE admin_id=$1", [id]);
    return row;
  });
}
/** An owner gives someone a new first password. */
export async function resetStaffPassword(id: number, me: number, password: string) {
  if (id === me) throw badRequest("yourself", "Use My password to change your own password");
  await tx(async (t) => {
    if (!(await t.run("UPDATE admins SET password_hash=$2, must_change_password=true WHERE id=$1", [id, hashPassword(password)]))) throw notFound("Login");
    await t.run("DELETE FROM sessions WHERE admin_id=$1", [id]);
  });
}
/** Signs out every other device, in case someone else knew the old password. */
export async function changeOwnPassword(req: Request, me: number, current: string, password: string) {
  const row = (await db.one("SELECT password_hash FROM admins WHERE id=$1", [me]))!;
  if (!passwordMatches(current, row.passwordHash)) throw badRequest("bad_password", "Your current password is wrong");
  if (current === password) throw badRequest("same_password", "Choose a password that is different from the current one");
  await tx(async (t) => {
    await t.run("UPDATE admins SET password_hash=$2, must_change_password=false WHERE id=$1", [me, hashPassword(password)]);
    await t.run("DELETE FROM sessions WHERE admin_id=$1 AND token_hash<>$2", [me, sessionHash(req)]);
  });
}

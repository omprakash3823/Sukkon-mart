import { createHash, randomInt } from "node:crypto";
import { config } from "../config.js";
import { db, tx, type Db, type Row } from "../db.js";
import { ApiError, badRequest, conflict } from "../lib/http.js";

/** Checks mobile numbers with a code by SMS, through MSG91. Indian law wants the text of the SMS registered (DLT); MSG91 keeps it as a template. */

const MINUTES = 10;
const hash = (userId: number, phone: string, code: string) => createHash("sha256").update(`phone:${userId}:${phone}:${code}`).digest("hex");
const keys = () => db.one("SELECT auth_key, template_id FROM sms_settings WHERE id=1");
export const smsReady = async () => !!(await keys());

async function send(k: Row, phone: string, code: string): Promise<void> {
  const q = new URLSearchParams({ template_id: k.templateId, mobile: `91${phone}`, otp: code, otp_expiry: String(MINUTES) });
  const r = await fetch(`https://control.msg91.com/api/v5/otp?${q}`, { method: "POST", headers: { authkey: k.authKey, "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(15_000) });
  const b = (await r.json().catch(() => null)) as { type?: string; message?: string } | null;
  if (!r.ok || b?.type !== "success") throw new Error(`MSG91 answered ${r.status}: ${String(b?.message ?? "").slice(0, 200)}`);
}

/** The number may differ from the account's, for someone who mistyped it at sign-up. It only changes once the code is right. */
export async function sendPhoneCode(user: Row, phone: string): Promise<{ devCode?: string }> {
  if (await db.one("SELECT 1 FROM users WHERE phone=$1 AND id<>$2", [phone, user.id])) throw conflict("account_exists", "This mobile number belongs to another account");
  const k = await keys();
  if (!k && config.isProd) throw new ApiError(503, "sms_not_ready", "We can't send SMS yet. Please try again later.");
  const code = String(randomInt(100_000, 1_000_000));
  const id = await tx(async (t) => {
    await t.run("SELECT pg_advisory_xact_lock(hashtext('otp'), $1)", [user.id]);
    await t.run("SELECT pg_advisory_xact_lock(hashtext($1))", [`otp:${phone}`]);
    const n = (await t.one(`SELECT count(*) FILTER (WHERE created_at > now() - interval '10 minutes') AS recent, count(*) AS today
      FROM otp_codes WHERE (phone=$1 OR user_id=$2) AND created_at > now() - interval '1 day'`, [phone, user.id]))!;
    if (n.recent >= 3) throw new ApiError(429, "code_limit", "Too many codes requested. Try again in 10 minutes."); // every SMS costs money
    if (n.today >= 8) throw new ApiError(429, "code_limit", "Too many codes requested today. Try again tomorrow.");
    return (await t.one("INSERT INTO otp_codes (user_id, phone, code_hash, expires_at) VALUES ($1,$2,$3, now() + make_interval(mins => $4)) RETURNING id", [user.id, phone, hash(user.id, phone, code), MINUTES]))!.id as number;
  });
  if (!k) return { devCode: code };
  try { await send(k, phone, code); }
  catch (e) {
    console.error("phone code failed", e);
    await db.run("UPDATE otp_codes SET consumed_at=now() WHERE id=$1", [id]); // still counted, because MSG91 may have sent it
    throw new ApiError(502, "sms_failed", "We couldn't send the SMS. Check the number and try again.");
  }
  return {};
}

export async function checkPhoneCode(userId: number, phone: string, code: string) {
  const row = await db.one(
    `UPDATE otp_codes SET attempts = attempts + 1
     WHERE id = (SELECT id FROM otp_codes WHERE user_id=$1 AND phone=$2 ORDER BY id DESC LIMIT 1) AND consumed_at IS NULL AND expires_at > now() AND attempts < 5
     RETURNING id, code_hash`, [userId, phone]);
  if (!row) throw badRequest("code_expired", "This code has expired. Please request a new one.");
  if (row.codeHash !== hash(userId, phone, code)) throw badRequest("code_wrong", "Incorrect code");
  await tx(async (t) => {
    if (!(await t.run("UPDATE otp_codes SET consumed_at=now() WHERE id=$1 AND consumed_at IS NULL", [row.id]))) throw badRequest("code_expired", "This code was already used. Please request a new one.");
    if (await t.one("SELECT 1 FROM users WHERE phone=$1 AND id<>$2", [phone, userId])) throw conflict("account_exists", "This mobile number belongs to another account");
    await t.run("UPDATE users SET phone=$2, phone_verified_at=now() WHERE id=$1 AND deleted_at IS NULL", [userId, phone]);
  });
}
export const cleanPhoneCodes = () => db.run("DELETE FROM otp_codes WHERE created_at < now() - interval '2 days'");

const OPEN = "'placed','accepted','packed','out_for_delivery'";
/** Called while the customer's row is locked, so two orders at the same moment cannot both slip under the limit. */
export async function assertMayOrder(t: Db, userId: number, method: string, total: number, s: Row) {
  const u = (await t.one("SELECT phone_verified_at, cod_blocked FROM users WHERE id=$1", [userId]))!;
  if (!u.phoneVerifiedAt && (s.phoneCheck === "all" || (s.phoneCheck === "cod" && method === "cod")))
    throw conflict("phone_unverified", "Please confirm your mobile number first. If the app does not ask for a code, update it.");
  if (method !== "cod") return;
  if (u.codBlocked) throw badRequest("cod_blocked", "Cash on delivery is not available for your account. Please pay online.");
  if (s.codMaxAmount != null && total > s.codMaxAmount) throw badRequest("cod_max_amount", `Cash on delivery is only for orders up to ₹${s.codMaxAmount / 100}`);
  if (s.codMaxOpen == null) return;
  const { n } = (await t.one(`SELECT count(*) AS n FROM orders o WHERE o.user_id=$1 AND o.payment_method='cod' AND EXISTS (SELECT 1 FROM vendor_orders vo WHERE vo.order_id=o.id AND vo.status IN (${OPEN}))`, [userId]))!;
  if (n >= s.codMaxOpen) throw conflict("cod_max_open", `You already have ${n} cash on delivery ${n === 1 ? "order" : "orders"} on the way. Wait for them, or pay for this one now.`);
}

/* ---------- admin panel ---------- */
/** Never includes the key, only whether there is one. */
export async function smsStatus() {
  const k = await keys();
  return { configured: !!k, templateId: k?.templateId ?? "" };
}
export async function saveSms(authKey: string, templateId: string) {
  const old = await keys();
  if (!authKey && !old) throw badRequest("validation", "Enter the MSG91 auth key");
  await db.run(`INSERT INTO sms_settings (auth_key, template_id) VALUES ($1,$2) ON CONFLICT (id) DO UPDATE SET auth_key=$1, template_id=$2, updated_at=now()`, [authKey || old!.authKey, templateId]);
}
export async function testSms(phone: string) {
  const k = await keys();
  if (!k) throw badRequest("sms_not_ready", "Save the MSG91 details first");
  try { await send(k, phone, String(randomInt(100_000, 1_000_000))); }
  catch (e: any) { throw badRequest("sms_failed", String(e?.message ?? e).slice(0, 250)); }
}

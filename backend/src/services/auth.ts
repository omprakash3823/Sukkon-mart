import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { type Db, db, tx } from "../db.js";
import { ApiError, badRequest, conflict } from "../lib/http.js";
import { codeEmail, welcomeEmail } from "./emails.js";
import { revealsCode, sendMail } from "./mailer.js";
import { getSettings } from "./orders.js";
import { checkLoginCode } from "./phone.js";
import { inviter } from "./wallet.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const unauthorized = () => new ApiError(401, "unauthorized", "Please log in again");

export function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(pw, salt, 64).toString("hex")}`;
}
const NO_PASSWORD = hashPassword(randomBytes(16).toString("hex"));
/** Does the same work when there is no account or password, so timing doesn't reveal which logins exist. */
export function passwordMatches(pw: string, stored: string | null | undefined): boolean {
  const [salt = "", hash = ""] = (stored || NO_PASSWORD).split(":");
  return timingSafeEqual(scryptSync(pw, salt, 64), Buffer.from(hash, "hex")) && !!stored;
}

async function createSession(col: "user_id" | "admin_id", id: number, days: number, t: Db = db): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await t.run(
    `INSERT INTO sessions (token_hash, ${col}, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`,
    [sha(token), id, days],
  );
  return token;
}

/* ---------- codes sent by email ---------- */
export type Purpose = "signup" | "reset" | "delete";
const CODE_MINUTES = 10;
const codeHash = (email: string, purpose: Purpose, code: string) => sha(`${purpose}:${email}:${code}`);

/** Stores a new code, which replaces the last one. Limits per address protect inboxes and the daily email quota. */
async function newCode(email: string, purpose: Purpose) {
  const code = String(randomInt(100_000, 1_000_000));
  const id = await tx(async (t) => {
    await t.run("SELECT pg_advisory_xact_lock(hashtext($1))", [email]);
    const n = (await t.one(`SELECT count(*) FILTER (WHERE created_at > now() - interval '10 minutes') AS recent, count(*) AS today
      FROM email_codes WHERE email=$1 AND created_at > now() - interval '1 day'`, [email]))!;
    if (n.recent >= 4) throw new ApiError(429, "code_limit", "Too many codes requested. Try again in 10 minutes.");
    if (n.today >= 15) throw new ApiError(429, "code_limit", "Too many codes requested today. Try again tomorrow.");
    return (await t.one("INSERT INTO email_codes (email, purpose, code_hash, expires_at) VALUES ($1,$2,$3, now() + make_interval(mins => $4)) RETURNING id",
      [email, purpose, codeHash(email, purpose, code), CODE_MINUTES]))!.id as number;
  });
  return { id, code };
}

export async function useCode(email: string, purpose: Purpose, code: string) {
  // Counting the attempt in the same statement stops parallel guesses from sharing one attempt.
  const row = await db.one(
    `UPDATE email_codes SET attempts = attempts + 1
     WHERE id = (SELECT id FROM email_codes WHERE email=$1 AND purpose=$2 ORDER BY id DESC LIMIT 1)
       AND consumed_at IS NULL AND expires_at > now() AND attempts < 5
     RETURNING id, code_hash`, [email, purpose]);
  if (!row) throw badRequest("code_expired", "This code has expired. Please request a new one.");
  if (row.codeHash !== codeHash(email, purpose, code)) throw badRequest("code_wrong", "Incorrect code");
  if (!(await db.run("UPDATE email_codes SET consumed_at = now() WHERE id=$1 AND consumed_at IS NULL", [row.id])))
    throw badRequest("code_expired", "This code was already used. Please request a new one.");
}

/* ---------- customers and vendors ---------- */
export const USER = "id, phone, name, email, business_gstin, business_name, business_address, phone_verified_at IS NOT NULL AS phone_verified, refund_upi, wants_offers";
const blocked = () => new ApiError(403, "blocked", "This account is blocked. Please contact support.");

async function assertNew(phone: string, email: string) {
  const u = await db.one("SELECT email_verified_at, lower(email)=$2 AS same_email FROM users WHERE phone=$1 OR (lower(email)=$2 AND email_verified_at IS NOT NULL) LIMIT 1", [phone, email]);
  if (!u) return;
  // Accounts from before email login. We can't tell who owns the number, so only the admin may attach an email.
  if (!u.emailVerifiedAt) throw conflict("account_exists", "This mobile number already has an account. Contact support to add your email to it.");
  throw conflict("account_exists", u.sameEmail ? "This email already has an account. Log in or use Forgot password." : "This mobile number already has an account. Log in or use Forgot password.");
}

export async function requestSignup(phone: string, email: string): Promise<{ devCode?: string }> {
  await assertNew(phone, email);
  const reveal = await revealsCode();
  const { id, code } = await newCode(email, "signup");
  try {
    await sendMail(codeEmail(email, "signup", code, CODE_MINUTES));
  } catch (e) {
    console.error("signup email failed", e);
    await db.run("DELETE FROM email_codes WHERE id=$1", [id]);
    throw new ApiError(502, "mail_failed", "We couldn't send the email. Check the address and try again.");
  }
  return reveal ? { devCode: code } : {};
}

export async function signup(b: { name: string; phone: string; email: string; password: string; seller: boolean; code: string; referralCode?: string }) {
  const by = await inviter(b.referralCode ?? "");
  await assertNew(b.phone, b.email); // before the code is used up
  await useCode(b.email, "signup", b.code);
  const user = (await db.one(
    `INSERT INTO users (phone, name, email, password_hash, email_verified_at, referred_by) VALUES ($1,$2,$3,$4, now(), $5) RETURNING ${USER}`,
    [b.phone, b.name, b.email, hashPassword(b.password), by]))!;
  // The account works even if this email doesn't get through, so nobody waits for it.
  getSettings().then((s) => sendMail(welcomeEmail(user, b.seller, s))).catch((e) => console.error("welcome email failed", e));
  return { token: await createSession("user_id", user.id, 60), user };
}

export async function login(name: string, password: string) {
  const email = name.includes("@");
  const u = await db.one(`SELECT ${USER}, password_hash, is_blocked FROM users WHERE ${email ? "lower(email)=$1 AND email_verified_at IS NOT NULL" : "phone=$1"}`,
    [email ? name.toLowerCase() : name.replace(/^\+91/, "").replace(/\s/g, "")]);
  if (!passwordMatches(password, u?.passwordHash)) throw badRequest("bad_login", "Wrong mobile number, email or password");
  if (u!.isBlocked) throw blocked();
  return { token: await createSession("user_id", u!.id, 60), user: { id: u!.id, phone: u!.phone, name: u!.name, email: u!.email, businessGstin: u!.businessGstin, businessName: u!.businessName, businessAddress: u!.businessAddress, phoneVerified: u!.phoneVerified, refundUpi: u!.refundUpi, wantsOffers: u!.wantsOffers } };
}

export async function loginWithSms(phone: string, code: string) {
  const id = await checkLoginCode(phone, code);
  return { token: await createSession("user_id", id, 60), user: await db.one(`SELECT ${USER} FROM users WHERE id=$1`, [id]) };
}

/** Answers the same way whether or not the account exists. */
const codeForAccount = (purpose: "reset" | "delete") => async (email: string): Promise<{ devCode?: string }> => {
  const reveal = await revealsCode();
  const { code } = await newCode(email, purpose);
  if (await db.one("SELECT 1 FROM users WHERE lower(email)=$1 AND email_verified_at IS NOT NULL AND NOT is_blocked", [email]))
    sendMail(codeEmail(email, purpose, code, CODE_MINUTES)).catch((e) => console.error(`${purpose} email failed`, e));
  return reveal ? { devCode: code } : {};
};
export const requestReset = codeForAccount("reset"), sendDeleteCode = codeForAccount("delete");

export async function resetPassword(email: string, code: string, password: string) {
  await useCode(email, "reset", code);
  return tx(async (t) => {
    const user = await t.one(`UPDATE users SET password_hash=$2 WHERE lower(email)=$1 AND email_verified_at IS NOT NULL AND NOT is_blocked RETURNING ${USER}`, [email, hashPassword(password)]);
    if (!user) throw badRequest("code_wrong", "Incorrect code");
    await t.run("DELETE FROM sessions WHERE user_id=$1", [user.id]); // signs out whoever knew the old password
    return { token: await createSession("user_id", user.id, 60, t), user };
  });
}

/** Admin only: attaches a checked email. The person then sets a password with Forgot password. */
export async function setLoginEmail(userId: number, email: string): Promise<number> {
  return tx(async (t) => {
    const n = await t.run(
      `UPDATE users SET password_hash = CASE WHEN lower(email)=$2 AND email_verified_at IS NOT NULL THEN password_hash END, email=$2, email_verified_at=now() WHERE id=$1 AND deleted_at IS NULL`, [userId, email]);
    await t.run("DELETE FROM sessions WHERE user_id=$1", [userId]);
    return n;
  });
}

export async function adminLogin(username: string, password: string) {
  const admin = await db.one("SELECT id, password_hash, is_active FROM admins WHERE lower(username)=lower($1)", [username.trim()]);
  if (!passwordMatches(password, admin?.passwordHash) || !admin?.isActive)
    throw new ApiError(401, "bad_login", "Wrong username or password");
  await db.run("UPDATE admins SET last_login_at=now() WHERE id=$1", [admin.id]);
  await db.run("INSERT INTO admin_log (admin_id, action) VALUES ($1,'LOGIN')", [admin.id]);
  return { token: await createSession("admin_id", admin.id, 1) };
}

/** Identifies the login that makes this request. */
export const sessionHash = (req: Request) => sha(bearer(req) ?? "");
const bearer = (req: Request) => /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];

export async function logout(req: Request) {
  const token = bearer(req);
  if (token) await db.run("DELETE FROM sessions WHERE token_hash=$1", [sha(token)]);
}

export async function requireUser(req: Request, res: Response, next: NextFunction) {
  const token = bearer(req);
  const user = token && (await db.one(
    `SELECT ${USER} FROM users WHERE id=(SELECT user_id FROM sessions WHERE token_hash=$1 AND expires_at > now()) AND NOT is_blocked`, [sha(token)]));
  if (!user) throw unauthorized();
  res.locals.user = user;
  next();
}

/** Who is asking, on a page that also works without logging in. */
export async function userIdOf(req: Request): Promise<number | null> {
  const token = bearer(req);
  return (token && (await db.one("SELECT u.id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at > now() AND NOT u.is_blocked", [sha(token)]))?.id) || null;
}

export async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const token = bearer(req);
  const admin = token && (await db.one(
    `SELECT a.id, a.username, a.name, a.role, a.must_change_password FROM sessions s JOIN admins a ON a.id = s.admin_id
     WHERE s.token_hash=$1 AND a.is_active AND s.expires_at > now()`, [sha(token)]));
  if (!admin) throw unauthorized();
  res.locals.admin = admin;
  next();
}

/** Loads the caller's shop. Suspended shops may still finish orders, so writes check status themselves. */
export async function requireVendor(_req: Request, res: Response, next: NextFunction) {
  const vendor = await db.one("SELECT * FROM vendors WHERE owner_user_id=$1", [res.locals.user.id]);
  if (!vendor) throw new ApiError(403, "not_vendor", "Register your shop first");
  res.locals.vendor = vendor;
  next();
}
export function requireApprovedVendor(_req: Request, res: Response, next: NextFunction) {
  if (res.locals.vendor.status !== "approved")
    throw new ApiError(403, "vendor_not_approved", "Your shop is not approved to do this");
  next();
}

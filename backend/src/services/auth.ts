import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { db, tx } from "../db.js";
import { ApiError, badRequest } from "../lib/http.js";
import { otpSender } from "./otpSender.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const unauthorized = () => new ApiError(401, "unauthorized", "Please log in again");

export function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(pw, salt, 64).toString("hex")}`;
}
function passwordMatches(pw: string, stored: string): boolean {
  const [salt = "", hash = ""] = stored.split(":");
  const expected = Buffer.from(hash, "hex");
  return timingSafeEqual(scryptSync(pw, salt, 64), expected);
}

async function createSession(col: "user_id" | "admin_id", id: number, days: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.run(
    `INSERT INTO sessions (token_hash, ${col}, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`,
    [sha(token), id, days],
  );
  return token;
}

export async function requestOtp(phone: string): Promise<{ devOtp?: string }> {
  const code = otpSender.fixedCode ?? String(randomInt(100_000, 1_000_000));
  await tx(async (t) => {
    await t.run("SELECT pg_advisory_xact_lock(hashtext($1))", [phone]);
    const recent = await t.one("SELECT count(*) n FROM otp_codes WHERE phone=$1 AND created_at > now() - interval '10 minutes'", [phone]);
    if (recent!.n >= 4) throw new ApiError(429, "otp_limit", "Too many OTP requests. Try again in 10 minutes.");
    await t.run("INSERT INTO otp_codes (phone, code_hash, expires_at) VALUES ($1,$2, now() + interval '5 minutes')", [phone, sha(phone + code)]);
  });
  await otpSender.send(phone, code);
  return otpSender.revealsCode ? { devOtp: code } : {};
}

export async function verifyOtp(phone: string, code: string) {
  // Counting the attempt in the same statement stops parallel guesses from sharing one attempt.
  const otp = await db.one(
    `UPDATE otp_codes SET attempts = attempts + 1
     WHERE id = (SELECT id FROM otp_codes WHERE phone=$1 ORDER BY id DESC LIMIT 1)
       AND consumed_at IS NULL AND expires_at > now() AND attempts < 5
     RETURNING id, code_hash`,
    [phone],
  );
  if (!otp) throw badRequest("otp_expired", "OTP expired. Please request a new one.");
  if (otp.codeHash !== sha(phone + code)) throw badRequest("otp_wrong", "Incorrect OTP");
  if (!(await db.run("UPDATE otp_codes SET consumed_at = now() WHERE id=$1 AND consumed_at IS NULL", [otp.id])))
    throw badRequest("otp_expired", "OTP already used. Please request a new one.");
  const user = await db.one(
    `INSERT INTO users (phone) VALUES ($1) ON CONFLICT (phone) DO UPDATE SET phone = excluded.phone
     RETURNING id, phone, name, email, is_blocked`,
    [phone],
  );
  if (user!.isBlocked) throw new ApiError(403, "blocked", "This account is blocked. Please contact support.");
  return { token: await createSession("user_id", user!.id, 60), user };
}

export async function adminLogin(username: string, password: string) {
  const admin = await db.one("SELECT id, password_hash FROM admins WHERE username=$1", [username]);
  if (!admin || !passwordMatches(password, admin.passwordHash))
    throw new ApiError(401, "bad_login", "Wrong username or password");
  return { token: await createSession("admin_id", admin.id, 1) };
}

const bearer = (req: Request) => /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];

export async function logout(req: Request) {
  const token = bearer(req);
  if (token) await db.run("DELETE FROM sessions WHERE token_hash=$1", [sha(token)]);
}

export async function requireUser(req: Request, res: Response, next: NextFunction) {
  const token = bearer(req);
  const user = token && (await db.one(
    `SELECT u.id, u.phone, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash=$1 AND s.expires_at > now() AND NOT u.is_blocked`, [sha(token)]));
  if (!user) throw unauthorized();
  res.locals.user = user;
  next();
}

export async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const token = bearer(req);
  const admin = token && (await db.one(
    `SELECT a.id, a.username FROM sessions s JOIN admins a ON a.id = s.admin_id
     WHERE s.token_hash=$1 AND s.expires_at > now()`, [sha(token)]));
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

import { rateLimit } from "express-rate-limit";
const limited = (limit: number) => rateLimit({
  windowMs: 10 * 60_000, limit, standardHeaders: true, legacyHeaders: false,
  message: { error: { code: "rate_limited", message: "Too many attempts. Please wait a few minutes." } },
  skip: () => process.env.NODE_ENV === "test",
});
export const authLimiter = limited(40);
/** Slows down password guessing against one account, wherever the guesses come from. */
const perAccount = (field: string, prefix: string, help: string) => rateLimit({
  windowMs: 10 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true,
  keyGenerator: (req) => `${prefix}:${String(req.body?.[field] ?? "").trim().toLowerCase().slice(0, 120)}`,
  message: { error: { code: "rate_limited", message: `Too many wrong attempts. ${help}` } },
  skip: () => process.env.NODE_ENV === "test",
});
export const accountLimiter = perAccount("login", "account", "Wait 10 minutes or use Forgot password.");
export const adminAccountLimiter = perAccount("username", "admin", "Wait 10 minutes.");
export const adminLoginLimiter = limited(10);
export const crashLimiter = limited(20);

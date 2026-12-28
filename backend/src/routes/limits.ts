import { rateLimit } from "express-rate-limit";
const limited = (limit: number) => rateLimit({
  windowMs: 10 * 60_000, limit, standardHeaders: true, legacyHeaders: false,
  message: { error: { code: "rate_limited", message: "Too many attempts. Please wait a few minutes." } },
  skip: () => process.env.NODE_ENV === "test",
});
export const authLimiter = limited(40);
/** Slows down password guessing against one account, wherever the guesses come from. */
export const accountLimiter = rateLimit({
  windowMs: 10 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true,
  keyGenerator: (req) => `account:${String(req.body?.login ?? "").trim().toLowerCase().slice(0, 120)}`,
  message: { error: { code: "rate_limited", message: "Too many wrong attempts. Wait 10 minutes or use Forgot password." } },
  skip: () => process.env.NODE_ENV === "test",
});
export const adminLoginLimiter = limited(10);

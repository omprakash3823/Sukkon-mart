import { rateLimit } from "express-rate-limit";
const limited = (limit: number) => rateLimit({
  windowMs: 10 * 60_000, limit, standardHeaders: true, legacyHeaders: false,
  message: { error: { code: "rate_limited", message: "Too many attempts. Please wait a few minutes." } },
  skip: () => process.env.NODE_ENV === "test",
});
export const otpLimiter = limited(40);
export const adminLoginLimiter = limited(10);

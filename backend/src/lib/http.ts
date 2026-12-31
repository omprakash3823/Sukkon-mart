import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { z } from "zod";
import { isGstin, STATES } from "./gst.js";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}
export const badRequest = (code: string, msg: string) => new ApiError(400, code, msg);
export const conflict = (code: string, msg: string) => new ApiError(409, code, msg);
export const notFound = (what = "Item") => new ApiError(404, "not_found", `${what} not found`);

export const idParam = (req: Request, name = "id"): number => {
  const n = Number(req.params[name]);
  if (!Number.isInteger(n) || n <= 0 || n > 2147483647) throw notFound();
  return n;
};

const isDay = (s: string) => /^20\d\d-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00Z`)) && new Date(`${s}T00:00Z`).toISOString().startsWith(s);
/** Reusable field schemas. */
export const f = {
  day: z.string().refine(isDay, "Choose a valid date"),
  phone: z.string().trim().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit mobile number"),
  email: z.string().trim().toLowerCase().max(120).pipe(z.email("Enter a valid email")),
  password: z.string({ error: "Password is required" }).min(8, "Use at least 8 characters for your password").max(128, "Password is too long"),
  pincode: z.string().trim().regex(/^[1-9]\d{5}$/, "Enter a valid 6-digit pincode"),
  text: (label: string, max = 120) => z.string({ error: `${label} is required` }).trim().min(1, `${label} is required`).max(max, `${label} is too long`),
  optText: (max = 300) => z.string().trim().max(max).default(""),
  ifsc: z.string().trim().toUpperCase().regex(/^([A-Z]{4}0[A-Z0-9]{6})?$/, "Enter the 11-character IFSC code, e.g. SBIN0001234"),
  bankAccount: z.string().trim().regex(/^(\d{9,18})?$/, "Enter the bank account number: 9 to 18 digits"),
  upi: z.string().trim().regex(/^([\w.\-]{2,}@[A-Za-z][\w.\-]+)?$/, "Enter a valid UPI ID, e.g. name@bank"),
  paise: z.number().int().min(0).max(100_000_000),
  bps: z.number().int().min(0).max(10_000),
  lat: z.number().min(-90).max(90).nullish(),
  lng: z.number().min(-180).max(180).nullish(),
  image: z.string().regex(/^\/(uploads|seed)\/[\w.\-]+$/, "Invalid image").nullish(),
  /** Some pieces of some items of an order. */
  itemQtys: z.array(z.object({ id: z.number().int().positive(), qty: z.number().int().min(1).max(1000) })).max(100)
    .refine((a) => new Set(a.map((i) => i.id)).size === a.length, "Each item can only be listed once"),
  gstin: z.string().trim().toUpperCase().max(15).refine((s) => s === "" || isGstin(s), "This GSTIN is not valid. Check each letter and digit."),
  gstEnrolment: z.string().trim().toUpperCase().regex(/^([A-Z0-9]{10,20})?$/, "Enter a valid GST enrolment number"),
  stateCode: z.string().refine((s) => s === "" || s in STATES, "Choose a state"), // "" = work it out from the pincode
  page: z.coerce.number().int().min(1).max(10_000).default(1),
};

export function errorHandler(err: any, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  const send = (status: number, code: string, message: string) => res.status(status).json({ error: { code, message } });
  if (err instanceof ApiError) return send(err.status, err.code, err.message);
  if (err instanceof z.ZodError) return send(400, "validation", err.issues[0]?.message ?? "Invalid input");
  if (err instanceof multer.MulterError)
    return send(400, "upload", err.code === "LIMIT_FILE_SIZE" ? (err.field === "file" ? "The file must be under 25 MB" : "Image must be under 5 MB") : "Upload failed");
  if (err?.type === "entity.parse.failed") return send(400, "bad_json", "Malformed request");
  if (err?.type === "entity.too.large") return send(413, "too_large", "Request is too large");
  if (err?.code === "23505") return send(409, "duplicate", "That already exists");
  if (err?.code === "23503") return send(409, "in_use", "This is linked to other records");
  console.error(err);
  return send(500, "server_error", "Something went wrong. Please try again.");
}

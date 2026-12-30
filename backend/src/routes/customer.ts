import { Router } from "express";
import QRCode from "qrcode";
import { z } from "zod";
import { db, type Row } from "../db.js";
import { deleteWithCode, deleteWithPassword, requestDeleteCode } from "../services/account.js";
import { areaList, serve } from "../services/range.js";
import { STATES, stateFromPincode } from "../lib/gst.js";
import { f, idParam, notFound } from "../lib/http.js";
import { login, logout, requestReset, requestSignup, requireUser, resetPassword, sessionHash, signup, USER } from "../services/auth.js";
import { home, NOT_EXPIRED, PRODUCT_COLUMNS, PRODUCT_DETAILS, productsByIds, searchProducts } from "../services/catalog.js";
import { assertMayComplain, complain, complaintBody, complaintPhoto } from "../services/complaints.js";
import { crashBody, saveCrash } from "../services/crashes.js";
import { checkPaid, payLink, webhook } from "../services/gateway.js";
import { billLink } from "../services/invoices.js";
import { cancelByCustomer, getSettings, loadOrders, placeOrder, quote, submitPayment } from "../services/orders.js";
import { checkPhoneCode, sendPhoneCode } from "../services/phone.js";
import { pushConfig, registerPhone } from "../services/push.js";
import { imageUpload, savePrivateImage, sendImage } from "../services/storage.js";
import { accountLimiter, authLimiter, crashLimiter } from "./limits.js";

export const customer = Router();

/* ---------- auth & profile (shared by the Customer and Vendor apps) ---------- */
const code = z.string().regex(/^\d{6}$/, "Enter the 6-digit code");
const signupBody = z.object({ name: f.text("Name", 80), phone: f.phone, email: f.email, password: f.password, seller: z.boolean().default(false) });
/** Step 1 checks the details and emails a code. Step 2 sends the same details with the code, so nothing half-finished is stored. */
customer.post("/auth/signup/code", authLimiter, async (req, res) => {
  const b = signupBody.parse(req.body);
  res.json({ ok: true, ...(await requestSignup(b.phone, b.email)) });
});
customer.post("/auth/signup", authLimiter, async (req, res) => {
  res.status(201).json(await signup(signupBody.extend({ code }).parse(req.body)));
});
customer.post("/auth/login", authLimiter, accountLimiter, async (req, res) => {
  const b = z.object({ login: f.text("Mobile number or email"), password: z.string().min(1, "Password is required").max(128) }).parse(req.body);
  res.json(await login(b.login, b.password));
});
customer.post("/auth/password/code", authLimiter, async (req, res) => {
  res.json({ ok: true, ...(await requestReset(z.object({ email: f.email }).parse(req.body).email)) });
});
customer.post("/auth/password", authLimiter, async (req, res) => {
  const b = z.object({ email: f.email, code, password: f.password }).parse(req.body);
  res.json(await resetPassword(b.email, b.code, b.password));
});
customer.post("/auth/logout", async (req, res) => {
  await logout(req);
  res.json({ ok: true });
});
customer.get("/me", requireUser, (_req, res) => { res.json(res.locals.user); });
customer.patch("/me", requireUser, async (req, res) => {
  // The email is the login, so it can't be changed here without checking it. The admin can change it.
  const b = z.object({ name: f.text("Name", 80) }).parse(req.body);
  res.json(await db.one(`UPDATE users SET name=$2 WHERE id=$1 RETURNING ${USER}`, [res.locals.user.id, b.name]));
});

/** A code by SMS, to check that the mobile number is real. */
customer.post("/me/phone/code", requireUser, authLimiter, async (req, res) => {
  res.json({ ok: true, ...(await sendPhoneCode(res.locals.user, z.object({ phone: f.phone }).parse(req.body).phone)) });
});
customer.post("/me/phone", requireUser, authLimiter, async (req, res) => {
  const b = z.object({ phone: f.phone, code }).parse(req.body);
  await checkPhoneCode(res.locals.user.id, b.phone, b.code);
  res.json(await db.one(`SELECT ${USER} FROM users WHERE id=$1`, [res.locals.user.id]));
});
customer.post("/me/delete", requireUser, authLimiter, async (req, res) => {
  await deleteWithPassword(res.locals.user.id, z.object({ password: z.string({ error: "Enter your password" }).min(1, "Enter your password").max(128) }).parse(req.body).password);
  res.json({ ok: true });
});
customer.post("/account/delete/code", authLimiter, async (req, res) => {
  const b = z.object({ email: f.email }).parse(req.body);
  res.json({ ok: true, ...(await requestDeleteCode(b.email)) });
});
customer.post("/account/delete", authLimiter, async (req, res) => {
  const b = z.object({ email: f.email, code }).parse(req.body);
  await deleteWithCode(b.email, b.code);
  res.json({ ok: true });
});
/** Asked at every start: is this version still good enough? */
customer.get("/app/config", async (_req, res) => {
  const s = await getSettings();
  res.json({ minVersion: s.minAppVersion ?? 0, latestVersion: s.latestAppVersion ?? 0 });
});
customer.post("/app/crash", crashLimiter, async (req, res) => { await saveCrash(crashBody.parse(req.body)); res.json({ ok: true }); });
customer.get("/push/config", async (_req, res) => { res.json(await pushConfig()); });
customer.post("/me/push", requireUser, async (req, res) => {
  await registerPhone(sessionHash(req), z.object({ token: z.string().min(20).max(4096) }).parse(req.body).token);
  res.json({ ok: true });
});

/* ---------- catalogue (public) ---------- */
const pinQuery = z.object({ pincode: f.pincode });
/** The pincode, and the exact place when the app knows it. */
const placeQuery = pinQuery.extend({ lat: z.coerce.number().min(-90).max(90).optional(), lng: z.coerce.number().min(-180).max(180).optional() });
const pointIn = (q: { lat?: number | null; lng?: number | null }) => (q.lat != null && q.lng != null ? { lat: q.lat, lng: q.lng } : null);
customer.get("/areas", async (_req, res) => {
  res.json(await areaList());
});
customer.get("/areas/check", async (req, res) => {
  const q = placeQuery.parse(req.query), { area } = await serve(q.pincode, pointIn(q));
  res.json({ serviceable: !!area, area });
});
customer.get("/categories", async (_req, res) => {
  res.json(await db.many("SELECT id, name, image_url, is_food FROM categories WHERE is_active ORDER BY sort_order, name"));
});
customer.get("/home", async (req, res) => { const q = placeQuery.parse(req.query); res.json(await home(q.pincode, pointIn(q))); });
customer.get("/products", async (req, res) => {
  const q = placeQuery.extend({
    categoryId: z.coerce.number().int().positive().optional(), vendorId: z.coerce.number().int().positive().optional(),
    q: z.string().trim().max(60).optional(), page: f.page,
  }).parse(req.query);
  res.json(await searchProducts({ ...q, point: pointIn(q) }));
});
customer.get("/products/:id", async (req, res) => {
  const p = await db.one(
    `SELECT ${PRODUCT_COLUMNS}, ${PRODUCT_DETAILS} FROM products p JOIN vendors v ON v.id=p.vendor_id JOIN categories c ON c.id=p.category_id
     WHERE p.id=$1 AND p.is_active AND NOT p.is_deleted AND NOT p.is_blocked AND v.status='approved' AND c.is_active AND ${NOT_EXPIRED}`, [idParam(req)]);
  if (!p) throw notFound("Product");
  res.json(p);
});

/* ---------- addresses ---------- */
const addressBody = z.object({
  label: f.text("Label", 30), recipient: f.text("Name", 80), phone: f.phone, line1: f.text("Address", 250),
  landmark: f.optText(120), city: f.text("City", 60), pincode: f.pincode, lat: f.lat, lng: f.lng,
});
const ADDRESS = `id, label, recipient, phone, line1, landmark, city, pincode, lat, lng`;
const withService = async (a: Row) => ({ ...a, serviceable: !!(await serve(a.pincode, pointIn(a))).area });
const addressValues = (b: z.infer<typeof addressBody>) =>
  [b.label, b.recipient, b.phone, b.line1, b.landmark, b.city, b.pincode, b.lat ?? null, b.lng ?? null];
customer.get("/addresses", requireUser, async (_req, res) => {
  res.json(await Promise.all((await db.many(`SELECT ${ADDRESS} FROM addresses WHERE user_id=$1 ORDER BY id DESC`, [res.locals.user.id])).map(withService)));
});
customer.post("/addresses", requireUser, async (req, res) => {
  res.status(201).json(await withService((await db.one(
    `INSERT INTO addresses (label, recipient, phone, line1, landmark, city, pincode, lat, lng, user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${ADDRESS}`, [...addressValues(addressBody.parse(req.body)), res.locals.user.id]))!));
});
customer.put("/addresses/:id", requireUser, async (req, res) => {
  const row = await db.one(
    `UPDATE addresses SET label=$1, recipient=$2, phone=$3, line1=$4, landmark=$5, city=$6, pincode=$7, lat=$8, lng=$9
     WHERE id=$10 AND user_id=$11 RETURNING ${ADDRESS}`, [...addressValues(addressBody.parse(req.body)), idParam(req), res.locals.user.id]);
  if (!row) throw notFound("Address");
  res.json(await withService(row));
});
customer.delete("/addresses/:id", requireUser, async (req, res) => {
  if (!(await db.run("DELETE FROM addresses WHERE id=$1 AND user_id=$2", [idParam(req), res.locals.user.id]))) throw notFound("Address");
  res.json({ ok: true });
});

/* ---------- cart & orders ---------- */
const cartItems = z.array(z.object({ productId: z.number().int().positive().max(2147483647), qty: z.number().int().min(1).max(50) }))
  .min(1, "Your cart is empty").max(60)
  .refine((a) => new Set(a.map((i) => i.productId)).size === a.length, "Duplicate items in cart");
customer.post("/cart/quote", async (req, res) => {
  const b = z.object({ pincode: f.pincode, lat: f.lat, lng: f.lng, items: cartItems }).parse(req.body);
  res.json(await quote(b.pincode, pointIn(b), b.items));
});

async function withUpi(order: Row) {
  const s = await getSettings();
  return {
    ...order, supportPhone: s.supportPhone,
    upi: order.paymentMethod === "upi" && order.status === "awaiting_payment"
      ? { id: s.upiId, name: s.upiName, uri: upiUri(s, order), qrUrl: s.upiQrUrl } : null,
  };
}
const upiUri = (s: Row, order: Row) =>
  `upi://pay?pa=${encodeURIComponent(s.upiId)}&pn=${encodeURIComponent(s.upiName)}&am=${(order.total / 100).toFixed(2)}&cu=INR&tn=${order.code}`;
async function ownOrder(id: number, userId: number): Promise<Row> {
  const [o] = await loadOrders("o.id=$1 AND o.user_id=$2", [id, userId], { audience: "customer" });
  if (!o) throw notFound("Order");
  return withUpi(o);
}

customer.post("/orders", requireUser, async (req, res) => {
  const b = z.object({
    addressId: z.number().int().positive(), items: cartItems, paymentMethod: z.enum(["cod", "upi", "online"]),
    expectedTotal: f.paise, idempotencyKey: z.string().min(8).max(64), note: f.optText(200),
    buyerGstin: f.gstin.default(""), buyerName: f.optText(120), buyerAddress: f.optText(250),
  }).refine((x) => !x.buyerGstin || x.buyerName.length >= 3, "Enter the business name for the GST bill")
    .superRefine((x, c) => {
      if (!x.buyerGstin) return;
      const pin = x.buyerAddress.match(/\b[1-9]\d{5}\b/g)?.at(-1), state = pin && stateFromPincode(pin);
      if (!pin) c.addIssue({ code: "custom", message: "Enter the registered address of the business, with its pincode" });
      else if (state && state !== x.buyerGstin.slice(0, 2)) c.addIssue({ code: "custom", message: `This GSTIN is registered in ${STATES[x.buyerGstin.slice(0, 2)]}, but the pincode of the business address is in ${STATES[state]}` });
    }).parse(req.body);
  res.status(201).json(await ownOrder(await placeOrder(res.locals.user.id, b), res.locals.user.id));
});
customer.get("/orders", requireUser, async (req, res) => {
  const page = f.page.parse(req.query.page);
  const rows = await loadOrders("o.user_id=$1", [res.locals.user.id], { audience: "customer", limit: 21, offset: (page - 1) * 20 });
  res.json({ items: rows.slice(0, 20), hasMore: rows.length > 20 });
});
customer.get("/orders/:id", requireUser, async (req, res) => { res.json(await ownOrder(idParam(req), res.locals.user.id)); });
customer.get("/orders/:id/upi-qr.png", requireUser, async (req, res) => {
  const o = await ownOrder(idParam(req), res.locals.user.id) as Row;
  if (!o.upi) throw notFound("QR code");
  res.type("png").send(await QRCode.toBuffer(o.upi.uri, { width: 600, margin: 2 }));
});
customer.post("/orders/:id/invoice", requireUser, async (req, res) => {
  const o = await ownOrder(idParam(req), res.locals.user.id);
  res.json(await billLink(o.id, "customer"));
});
customer.post("/orders/:id/payment", requireUser, imageUpload, async (req, res) => {
  const { utr } = z.object({
    utr: z.string({ error: "Enter the UTR / reference number" }).trim().toUpperCase().regex(/^[A-Z0-9]{10,24}$/, "Enter a valid UTR / reference number (usually 12 digits)"),
  }).parse(req.body);
  const id = idParam(req);
  await ownOrder(id, res.locals.user.id); // reject strangers before writing a file
  await submitPayment(id, res.locals.user.id, utr, req.file ? await savePrivateImage(req.file) : null);
  res.json(await ownOrder(id, res.locals.user.id));
});
customer.post("/orders/:id/cancel", requireUser, async (req, res) => {
  const id = idParam(req);
  await cancelByCustomer(id, res.locals.user.id, f.optText(200).parse(req.body?.reason) || "Cancelled by customer");
  res.json(await ownOrder(id, res.locals.user.id));
});

/* ---------- the same order again ---------- */
/** What of an old order can be bought now, at today's prices. The app puts it in the cart. */
customer.get("/orders/:id/again", requireUser, async (req, res) => {
  const q = placeQuery.parse(req.query), o = await ownOrder(idParam(req), res.locals.user.id);
  // Items the shop removed are gone from order_items, but the customer did want them.
  const wanted = new Map<number, { name: string; qty: number }>();
  for (const i of o.vendorOrders.flatMap((v: Row) => [...v.items ?? [], ...v.removals ?? []])) wanted.set(i.productId, { name: i.name, qty: (wanted.get(i.productId)?.qty ?? 0) + i.qty });
  const found = await productsByIds([...wanted.keys()], (await serve(q.pincode, pointIn(q))).shops);
  const items = found.filter((p) => p.stock > 0 && p.vendorOpen).map((product) => ({ product, qty: Math.min(wanted.get(product.id)!.qty, product.stock, 50) }));
  res.json({ items, missing: [...wanted].filter(([id]) => !items.some((i) => i.product.id === id)).map(([, w]) => w.name) });
});

/* ---------- online payment ---------- */
customer.post("/orders/:id/pay", requireUser, async (req, res) => { res.json({ url: await payLink(idParam(req), res.locals.user.id) }); });
customer.post("/orders/:id/pay/check", requireUser, async (req, res) => {
  const id = idParam(req);
  await checkPaid(id, res.locals.user.id);
  res.json(await ownOrder(id, res.locals.user.id));
});
/** Razorpay tells us about a payment here. app.ts keeps the raw body, because the signature is made over it. */
customer.post("/payments/razorpay", async (req, res) => {
  await webhook(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), String(req.headers["x-razorpay-signature"] ?? ""));
  res.json({ ok: true });
});

/* ---------- a problem with an order ---------- */
customer.post("/orders/:id/problem", requireUser, imageUpload, async (req, res) => {
  const id = idParam(req), uid = res.locals.user.id, b = complaintBody.parse(req.body);
  const vo = await assertMayComplain(id, uid, b.vendorOrderId); // before writing a file
  await complain(vo, uid, b, req.file ? await savePrivateImage(req.file) : null);
  res.status(201).json(await ownOrder(id, uid));
});
customer.get("/problems/:id/photo", requireUser, async (req, res) => { await sendImage(res, await complaintPhoto(idParam(req), { userId: res.locals.user.id }), false); });

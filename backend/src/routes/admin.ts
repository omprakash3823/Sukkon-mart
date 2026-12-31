import { Router } from "express";
import { z } from "zod";
import { db, tx, type Row } from "../db.js";
import { isGstin, isTcsGstin, STATES, stateFromPincode } from "../lib/gst.js";
import { badRequest, f, idParam, notFound } from "../lib/http.js";
import { deleteAccount } from "../services/account.js";
import { adminLogin, logout, requireAdmin, setLoginEmail } from "../services/auth.js";
import { addBanner, bannerBody, bannerList, editBanner } from "../services/banners.js";
import { closeComplaint, complaintList, complaintPhoto } from "../services/complaints.js";
import { addCoupon, couponBody, couponList, editCoupon } from "../services/coupons.js";
import { crashList, forgetCrash } from "../services/crashes.js";
import { shopStatusEmail, testEmail } from "../services/emails.js";
import { gatewayStatus, refundOnline, saveGateway } from "../services/gateway.js";
import { einvoiceFile, einvoicesWaiting, gstr1, gstr3b, gstr8, saveIrns } from "../services/gstFiling.js";
import { gstReport, reportCsv } from "../services/gstReports.js";
import { billLink, commissionBillLink, commissionBills, makeLink } from "../services/invoices.js";
import { mailProblem, mailStatus, saveMailSettings, sendMail, testConnection } from "../services/mailer.js";
import { advance, cancelVendorOrder, deliveryFailed, failedBody, getSettings, loadOrders, refundDelivered, removeBody, removeItems, resolveRefund, reviewPayment } from "../services/orders.js";
import { approveRange, endActive, rangeList, rejectRange, stopRange, withReach, withShopCounts } from "../services/range.js";
import { saveSms, smsReady, smsStatus, testSms } from "../services/phone.js";
import { broadcastBody, broadcastList, broadcastReach, sendBroadcast } from "../services/inbox.js";
import { adjustWallet } from "../services/wallet.js";
import { flushPush, notify, pushStatus, savePush, testPush } from "../services/push.js";
import { addStaff, changeOwnPassword, editStaff, logList, newStaff, recordChanges, requireRole, resetStaffPassword, staffList, updateStaff } from "../services/staff.js";
import { legalBody, missing, saveLegal } from "../services/legal.js";
import { profitReport } from "../services/profit.js";
import { deleteProduct, productBody, updateProduct } from "../services/products.js";
import { declineBody, declineReturn, finishReplacement, moveReturn, refundReturn, returnList, returnPhoto } from "../services/returns.js";
import { hideReview, reviewList } from "../services/reviews.js";
import { pickupPhoto, waiveArrival, waiveBody } from "../services/pickup.js";
import { addRider, assignBody, assignRider, cashBody, payBody, payRider, rateBody, riderBody, riderChange, riderList, setRate, setRiderActive, takeCash } from "../services/riders.js";
import { slotBody } from "../services/slots.js";
import { mapsStatus, saveMaps } from "../services/ways.js";
import { imageUpload, savePublicImage, sendImage } from "../services/storage.js";
import { adminAccountLimiter, adminLoginLimiter } from "./limits.js";

export const admin = Router();
admin.post("/login", adminLoginLimiter, adminAccountLimiter, async (req, res) => {
  const b = z.object({ username: z.string().max(60), password: z.string().max(200) }).parse(req.body);
  res.json(await adminLogin(b.username, b.password));
});
admin.use(requireAdmin, requireRole, recordChanges); // staff.ts decides who may use which route

/* ---------- logins ---------- */
admin.get("/me", (_req, res) => { res.json(res.locals.admin); });
admin.post("/password", adminLoginLimiter, async (req, res) => {
  const b = z.object({ current: z.string().max(200), password: f.password }).parse(req.body);
  await changeOwnPassword(req, res.locals.admin.id, b.current, b.password);
  res.json({ ok: true });
});
admin.get("/staff", async (_req, res) => { res.json(await staffList()); });
admin.post("/staff", async (req, res) => { res.status(201).json(await addStaff(newStaff.parse(req.body))); });
admin.put("/staff/:id", async (req, res) => { res.json(await updateStaff(idParam(req), res.locals.admin.id, editStaff.parse(req.body))); });
admin.post("/staff/:id/password", async (req, res) => {
  await resetStaffPassword(idParam(req), res.locals.admin.id, z.object({ password: f.password }).parse(req.body).password);
  res.json({ ok: true });
});
admin.get("/log", async (req, res) => {
  const { page } = listQuery.parse(req.query), staff = z.coerce.number().int().positive().nullable().catch(null).parse(req.query.status || null);
  res.json(paged(await logList(staff, LIMIT + 1, (page - 1) * LIMIT)));
});
admin.post("/logout", async (req, res) => { await logout(req); res.json({ ok: true }); });
admin.post("/uploads", imageUpload, async (req, res) => { res.status(201).json({ url: await savePublicImage(req.file) }); });

const LIMIT = 50;
const listQuery = z.object({ q: z.string().trim().max(60).default(""), status: z.string().max(30).default(""), page: f.page });
const like = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;
const paged = <T>(rows: T[]) => ({ items: rows.slice(0, LIMIT), hasMore: rows.length > LIMIT });
const mustChange = (n: number, what: string) => { if (!n) throw notFound(what); };

/* ---------- dashboard ---------- */
admin.get("/dashboard", async (_req, res) => {
  const totals = await db.one(`SELECT
    (SELECT coalesce(sum(net_sales),0) FROM vendor_orders WHERE status='delivered') AS total_sales,
    (SELECT coalesce(sum(vo.net_sales),0) FROM vendor_orders vo JOIN vendors v ON v.id=vo.vendor_id WHERE vo.status='delivered' AND v.is_platform_store) AS own_store_sales,
    (SELECT coalesce(sum(vo.net_earning),0) FROM vendor_orders vo JOIN vendors v ON v.id=vo.vendor_id WHERE vo.status='delivered' AND NOT v.is_platform_store) AS vendor_earnings,
    (SELECT coalesce(sum(amount) FILTER (WHERE type LIKE 'commission%'),0) FROM platform_ledger) AS commission,
    (SELECT coalesce(sum(amount) FILTER (WHERE type LIKE 'delivery%'),0) FROM platform_ledger) AS delivery_fees,
    (SELECT coalesce(-sum(amount) FILTER (WHERE type LIKE 'coupon%'),0) FROM platform_ledger) AS coupon_cost,
    (SELECT coalesce(-sum(amount) FILTER (WHERE type LIKE 'wallet%'),0) FROM platform_ledger) AS wallet_cost,
    (SELECT coalesce(sum(amount),0) FROM wallet_ledger) AS wallet_open,
    (SELECT count(*) FROM vendor_orders WHERE status='packed' AND delivery_problem IS NOT NULL) AS not_delivered,
    (SELECT count(*) FROM orders WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS orders_today,
    (SELECT count(*) FROM vendor_orders WHERE status IN ('placed','accepted','packed','out_for_delivery')) AS open_orders,
    (SELECT count(*) FROM vendor_orders WHERE status='placed' AND late_at IS NOT NULL) AS late_orders,
    (SELECT count(*) FROM payments WHERE status='submitted') AS payments_to_verify,
    (SELECT count(*) FROM refunds WHERE status='pending') AS refunds_pending,
    (SELECT count(*) FROM complaints WHERE status='open') AS problems_open,
    (SELECT count(*) FROM returns WHERE status IN ('requested','approved','collected')) AS returns_open,
    (SELECT count(*) FROM vendors WHERE status='pending') AS vendors_pending,
    (SELECT count(*) FROM range_requests WHERE status='pending') AS ranges_pending,
    (SELECT coalesce(-sum(amount),0) FROM vendor_ledger WHERE type='range_fee') AS range_fees,
    (SELECT count(*) FROM users) AS customers`);
  const daily = await db.many(`SELECT to_char(d, 'YYYY-MM-DD') AS day, coalesce(sum(vo.net_sales),0) AS sales, coalesce(sum(vo.net_commission),0) AS commission
    FROM generate_series((now() AT TIME ZONE 'Asia/Kolkata')::date - 13, (now() AT TIME ZONE 'Asia/Kolkata')::date, interval '1 day') d
    LEFT JOIN vendor_orders vo ON vo.status='delivered' AND (vo.delivered_at AT TIME ZONE 'Asia/Kolkata')::date = d::date GROUP BY d ORDER BY d`);
  if (res.locals.admin.role === "orders") { // no business totals
    const t = totals as Record<string, unknown>;
    return void res.json({ ordersToday: t.ordersToday, openOrders: t.openOrders, lateOrders: t.lateOrders, notDelivered: t.notDelivered, problemsOpen: t.problemsOpen, returnsOpen: t.returnsOpen });
  }
  res.json({ ...totals, daily });
});

/* ---------- customers ---------- */
admin.get("/customers", async (req, res) => {
  const { q, page } = listQuery.parse(req.query);
  res.json(paged(await db.many(
    `SELECT u.id, u.phone, u.name, u.email, u.email_verified_at IS NOT NULL AS can_log_in, u.phone_verified_at IS NOT NULL AS phone_verified, u.cod_blocked, u.is_blocked, u.deleted_at IS NOT NULL AS is_deleted, u.created_at, count(o.id) AS orders,
       (SELECT coalesce(sum(amount),0) FROM wallet_ledger WHERE user_id=u.id) AS wallet,
       (SELECT count(*) FROM vendor_orders vo JOIN orders x ON x.id=vo.order_id WHERE x.user_id=u.id AND vo.delivery_problem='refused') AS refused,
       EXISTS (SELECT 1 FROM vendors v WHERE v.owner_user_id=u.id) AS is_vendor
     FROM users u LEFT JOIN orders o ON o.user_id=u.id WHERE u.phone LIKE $1 OR u.name ILIKE $1 OR u.email ILIKE $1
     GROUP BY u.id ORDER BY u.id DESC LIMIT ${LIMIT + 1} OFFSET $2`, [like(q), (page - 1) * LIMIT])));
});
admin.post("/customers/:id/block", async (req, res) => {
  const { blocked } = z.object({ blocked: z.boolean() }).parse(req.body);
  mustChange(await db.run("UPDATE users SET is_blocked=$2 WHERE id=$1 AND deleted_at IS NULL", [idParam(req), blocked]), "Customer");
  res.json({ ok: true });
});
/** For someone who keeps refusing cash orders. They can still pay first. */
admin.post("/customers/:id/cod", async (req, res) => {
  const { blocked } = z.object({ blocked: z.boolean() }).parse(req.body);
  mustChange(await db.run("UPDATE users SET cod_blocked=$2 WHERE id=$1 AND deleted_at IS NULL", [idParam(req), blocked]), "Customer");
  res.json({ ok: true });
});

/** For someone who asks support, because they cannot use the app or their email. */
admin.post("/customers/:id/delete", async (req, res) => { await deleteAccount(idParam(req)); res.json({ ok: true }); });
admin.post("/customers/:id/email", async (req, res) => {
  mustChange(await setLoginEmail(idParam(req), z.object({ email: f.email }).parse(req.body).email), "Customer");
  res.json({ ok: true });
});

admin.post("/customers/:id/wallet", async (req, res) => {
  const b = z.object({ amount: z.number({ error: "Enter the amount" }).int().min(-10_000_000).max(10_000_000).refine((n) => n !== 0, "Enter the amount"), note: f.text("Reason", 200) }).parse(req.body);
  await adjustWallet(idParam(req), b.amount, b.note);
  res.json({ ok: true });
});

/* ---------- messages to customers ---------- */
admin.get("/broadcasts", async (_req, res) => { res.json(await broadcastList()); });
admin.post("/broadcasts/reach", async (req, res) => { res.json({ people: await broadcastReach(broadcastBody.shape.pincodes.parse(req.body?.pincodes)) }); });
admin.post("/broadcasts", async (req, res) => { res.status(201).json(await sendBroadcast(broadcastBody.parse(req.body))); });

/* ---------- vendors ---------- */
admin.get("/vendors", async (req, res) => {
  const { q, status, page } = listQuery.parse(req.query);
  res.json(paged(await withReach(await db.many(
    `SELECT v.*, u.phone,
       (SELECT count(*) FROM products WHERE vendor_id=v.id AND NOT is_deleted) AS products,
       EXISTS (SELECT 1 FROM products p JOIN categories c ON c.id=p.category_id WHERE p.vendor_id=v.id AND NOT p.is_deleted AND c.is_food) AS sells_food,
       (SELECT coalesce(sum(net_sales),0) FROM vendor_orders WHERE vendor_id=v.id AND status='delivered') AS sales,
       (SELECT coalesce(sum(net_commission),0) FROM vendor_orders WHERE vendor_id=v.id AND status='delivered') AS commission,
       (SELECT coalesce(sum(net_earning),0) FROM vendor_orders WHERE vendor_id=v.id AND status='delivered') AS earnings,
       (SELECT coalesce(sum(amount),0) FROM vendor_ledger WHERE vendor_id=v.id) AS balance
     FROM vendors v JOIN users u ON u.id=v.owner_user_id
     WHERE ($2='' OR v.status=$2) AND (v.store_name ILIKE $1 OR u.phone LIKE $1)
     ORDER BY (v.status='pending') DESC, v.is_platform_store DESC, v.id LIMIT ${LIMIT + 1} OFFSET $3`, [like(q), status, (page - 1) * LIMIT]))));
});
admin.post("/vendors/:id/status", async (req, res) => {
  const b = z.object({ status: z.enum(["approved", "rejected", "suspended"]), note: f.optText(300) }).parse(req.body);
  const id = idParam(req), [title, text] = { approved: ["Your shop is approved", "You can add products and sell now"], rejected: ["Your shop was not approved", "Correct the details and send them again"], suspended: ["Your shop is paused", "Customers cannot see it now"] }[b.status];
  const body = b.note ? `${text}. ${b.note}` : text!;
  const to = await tx(async (t) => {
    const v = await t.one("SELECT * FROM vendors WHERE id=$1 FOR UPDATE", [id]);
    if (!v) throw notFound("Vendor");
    if (b.status === "approved" && (await t.one("SELECT 1 FROM users WHERE id=$1 AND deleted_at IS NOT NULL", [v.ownerUserId]))) throw badRequest("owner_deleted", "The owner deleted this account, so the shop stays closed");
    if (b.status === "approved" && !v.isPlatformStore && !isGstin(v.gstin) && !v.gstEnrolment)
      throw badRequest("gst_missing", "Add the shop's GSTIN, or its GST enrolment number if it is not registered, under Edit first. The law requires one of them to sell on a marketplace.");
    await t.run("UPDATE vendors SET status=$2, status_note=$3 WHERE id=$1", [id, b.status, b.note]);
    if (b.status === "suspended") await endActive(t, id, "Shop suspended"); // no monthly charge while it cannot sell
    if (v.status === b.status) return null;
    await notify(t, { userId: v.ownerUserId, side: "shop", tag: "shop-status", title: title!, body });
    return (await t.one("SELECT email FROM users WHERE id=$1 AND email_verified_at IS NOT NULL AND deleted_at IS NULL", [v.ownerUserId]))?.email as string | undefined;
  });
  void flushPush();
  if (to) sendMail(shopStatusEmail(to, title!, body)).catch((e) => console.error("shop status email failed", e));
  res.json({ ok: true });
});
admin.put("/vendors/:id", async (req, res) => {
  const b = z.object({
    storeName: f.text("Shop name", 80), address: f.text("Address", 250), pincode: f.pincode, lat: f.lat, lng: f.lng,
    commissionBps: f.bps.nullable(),
    gstin: f.gstin.optional(), gstScheme: z.enum(["regular", "composition"]).optional(), gstEnrolment: f.gstEnrolment.optional(), stateCode: f.stateCode.optional(), einvoice: z.boolean().optional(),
    fssai: z.string().trim().regex(/^(\d{14})?$/, "An FSSAI licence number has 14 digits").optional(),
  }).parse(req.body);
  const id = idParam(req);
  await tx(async (t) => {
    const v = await t.one(
      `UPDATE vendors SET store_name=$2, address=$3, pincode=$4, lat=$5, lng=$6, commission_bps=$7, gstin=coalesce($8,gstin), gst_scheme=coalesce($9,gst_scheme),
         gst_enrolment=coalesce($10,gst_enrolment), state_code=nullif(coalesce($11,state_code),''),
         einvoice_from=CASE $12::boolean WHEN true THEN coalesce(einvoice_from, now()) WHEN false THEN NULL ELSE einvoice_from END, fssai=coalesce($13,fssai) WHERE id=$1 RETURNING *`,
      [id, b.storeName, b.address, b.pincode, b.lat ?? null, b.lng ?? null, b.commissionBps, b.gstin ?? null, b.gstScheme ?? null, b.gstEnrolment ?? null, b.stateCode ?? null, b.einvoice ?? null, b.fssai ?? null]);
    if (!v) throw notFound("Vendor");
  });
  res.json({ ok: true });
});
admin.get("/vendors/:id/ledger", async (req, res) => {
  const { page } = listQuery.parse(req.query);
  res.json(paged(await db.many(
    `SELECT l.*, 'SM' || (100000 + vo.order_id) AS order_code FROM vendor_ledger l LEFT JOIN vendor_orders vo ON vo.id=l.vendor_order_id
     WHERE l.vendor_id=$1 ORDER BY l.id DESC LIMIT ${LIMIT + 1} OFFSET $2`, [idParam(req), (page - 1) * LIMIT])));
});
/** Records money that has already moved: payout = we paid the shop, settlement = the shop paid us. */
admin.post("/vendors/:id/settle", async (req, res) => {
  const b = z.object({ amount: f.paise.min(1), note: f.text("Reference", 200) }).parse(req.body);
  const id = idParam(req);
  await tx(async (t) => {
    if (!(await t.one("SELECT id FROM vendors WHERE id=$1 FOR UPDATE", [id]))) throw notFound("Vendor");
    const { balance } = (await t.one("SELECT coalesce(sum(amount),0) AS balance FROM vendor_ledger WHERE vendor_id=$1", [id]))!;
    if (b.amount > Math.abs(balance)) throw badRequest("too_much", "Amount is more than the outstanding balance");
    await t.run("INSERT INTO vendor_ledger (vendor_id, type, amount, note) VALUES ($1,$2,$3,$4)",
      [id, balance > 0 ? "payout" : "settlement", balance > 0 ? -b.amount : b.amount, b.note]);
  });
  res.json({ ok: true });
});

/* ---------- shops that want to deliver further ---------- */
admin.get("/ranges", async (req, res) => {
  const { status, page } = listQuery.parse(req.query);
  res.json(paged(await rangeList(status, LIMIT + 1, (page - 1) * LIMIT)));
});
admin.post("/ranges/:id/approve", async (req, res) => {
  const b = z.object({ km: z.number({ error: "Enter the distance" }).int().min(1).max(500), monthlyFee: z.number({ error: "Enter the monthly charge, or 0" }).int().min(0).max(100_000_000) }).parse(req.body);
  await approveRange(idParam(req), b.km, b.monthlyFee);
  res.json({ ok: true });
});
admin.post("/ranges/:id/reject", async (req, res) => {
  await rejectRange(idParam(req), z.object({ note: f.text("Reason", 300) }).parse(req.body).note);
  res.json({ ok: true });
});
admin.post("/ranges/:id/stop", async (req, res) => {
  await stopRange(idParam(req), z.object({ note: f.text("Reason", 300) }).parse(req.body).note);
  res.json({ ok: true });
});

/* ---------- products & categories ---------- */
admin.get("/products", async (req, res) => {
  const { q, page } = listQuery.parse(req.query);
  res.json(paged((await db.many(
    `SELECT p.*, to_char(p.expires_on, 'YYYY-MM-DD') AS expires_on, v.store_name, v.is_platform_store AS own, c.name AS category_name FROM products p JOIN vendors v ON v.id=p.vendor_id JOIN categories c ON c.id=p.category_id
     WHERE NOT p.is_deleted AND (p.name ILIKE $1 OR v.store_name ILIKE $1) ORDER BY p.id DESC LIMIT ${LIMIT + 1} OFFSET $2`, [like(q), (page - 1) * LIMIT])).map(({ photoSource: _s, costPrice, own, ...p }) => (own && res.locals.admin.role !== "orders" ? { ...p, costPrice } : p))));
});
/** What a shop pays for its goods stays with the shop. For your own store the owner sees and changes it. */
admin.put("/products/:id", async (req, res) => {
  const id = idParam(req), body = productBody.parse(req.body);
  const own = res.locals.admin.role !== "orders" && (await db.one("SELECT v.is_platform_store AS own FROM products p JOIN vendors v ON v.id=p.vendor_id WHERE p.id=$1", [id]))?.own;
  const { costPrice, ...saved } = await updateProduct(id, null, own ? body : { ...body, costPrice: undefined });
  res.json(own ? { ...saved, costPrice } : saved);
});
/** Profit on the goods of your own store. */
admin.get("/profit", async (req, res) => {
  const { days } = z.object({ days: z.coerce.number().int().min(1).max(366).default(30) }).parse(req.query);
  res.json(await profitReport((await db.one("SELECT id FROM vendors WHERE is_platform_store"))!.id, days));
});
admin.post("/products/:id/block", async (req, res) => {
  const { blocked } = z.object({ blocked: z.boolean() }).parse(req.body);
  mustChange(await db.run("UPDATE products SET is_blocked=$2 WHERE id=$1", [idParam(req), blocked]), "Product");
  res.json({ ok: true });
});
admin.delete("/products/:id", async (req, res) => { await deleteProduct(idParam(req), null); res.json({ ok: true }); });

const categoryBody = z.object({ name: f.text("Name", 60), imageUrl: f.image, sortOrder: z.number().int().min(0).max(10_000).default(0), isActive: z.boolean().default(true), isFood: z.boolean().optional(), isReturnable: z.boolean().optional() });
admin.get("/categories", async (_req, res) => {
  res.json(await db.many(`SELECT c.*, (SELECT count(*) FROM products p WHERE p.category_id=c.id AND NOT p.is_deleted) AS products FROM categories c ORDER BY sort_order, name`));
});
admin.post("/categories", async (req, res) => {
  const b = categoryBody.parse(req.body);
  res.status(201).json(await db.one("INSERT INTO categories (name, image_url, sort_order, is_active, is_food, is_returnable) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *", [b.name, b.imageUrl ?? null, b.sortOrder, b.isActive, b.isFood ?? false, b.isReturnable ?? !b.isFood]));
});
admin.put("/categories/:id", async (req, res) => {
  const b = categoryBody.parse(req.body);
  mustChange(await db.run("UPDATE categories SET name=$2, image_url=$3, sort_order=$4, is_active=$5, is_food=coalesce($6,is_food), is_returnable=coalesce($7,is_returnable) WHERE id=$1", [idParam(req), b.name, b.imageUrl ?? null, b.sortOrder, b.isActive, b.isFood ?? null, b.isReturnable ?? null]), "Category");
  res.json({ ok: true });
});
admin.delete("/categories/:id", async (req, res) => {
  mustChange(await db.run("DELETE FROM categories WHERE id=$1", [idParam(req)]), "Category");
  res.json({ ok: true });
});

/* ---------- delivery areas ---------- */
const areaBody = z.object({
  name: f.text("Area name", 80), city: f.text("City", 60), pincode: f.pincode, deliveryFee: f.paise, freeAbove: f.paise.nullable(),
  minOrder: f.paise, etaMinutes: z.number().int().min(1).max(1440), isActive: z.boolean().default(true),
  stateCode: f.stateCode.default(""), lat: f.lat, lng: f.lng,
}).refine((a) => a.stateCode || stateFromPincode(a.pincode), "Choose the state of this pincode");
const areaValues = (b: z.infer<typeof areaBody>) => [b.name, b.city, b.pincode, b.deliveryFee, b.freeAbove, b.minOrder, b.etaMinutes, b.isActive, b.stateCode || null, b.lat ?? null, b.lng ?? null];
admin.get("/areas", async (_req, res) => {
  res.json(await withShopCounts());
});
admin.post("/areas", async (req, res) => {
  res.status(201).json(await db.one(
    `INSERT INTO delivery_areas (name, city, pincode, delivery_fee, free_above, min_order, eta_minutes, is_active, state_code, lat, lng) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, areaValues(areaBody.parse(req.body))));
});
admin.put("/areas/:id", async (req, res) => {
  mustChange(await db.run(
    `UPDATE delivery_areas SET name=$1, city=$2, pincode=$3, delivery_fee=$4, free_above=$5, min_order=$6, eta_minutes=$7, is_active=$8, state_code=$9, lat=$10, lng=$11 WHERE id=$12`,
    [...areaValues(areaBody.parse(req.body)), idParam(req)]), "Area");
  res.json({ ok: true });
});
admin.delete("/areas/:id", async (req, res) => {
  mustChange(await db.run("DELETE FROM delivery_areas WHERE id=$1", [idParam(req)]), "Area");
  res.json({ ok: true });
});

/* ---------- orders, payments, refunds ---------- */
admin.get("/orders", async (req, res) => {
  const { q, status, page } = listQuery.parse(req.query);
  res.json(paged(await loadOrders(
    `($1='' OR 'SM' || (100000 + o.id) = upper($1) OR u.phone = $1) AND ($2='' OR EXISTS (SELECT 1 FROM vendor_orders z WHERE z.order_id=o.id AND CASE WHEN $2='late' THEN z.status='placed' AND z.late_at IS NOT NULL WHEN $2='failed' THEN z.status='packed' AND z.delivery_problem IS NOT NULL ELSE z.status=$2 END))`,
    [q, status], { audience: "admin", limit: LIMIT + 1, offset: (page - 1) * LIMIT })));
});
admin.post("/vendor-orders/:id/status", async (req, res) => {
  const { status } = z.object({ status: z.enum(["accepted", "packed", "out_for_delivery", "delivered"]) }).parse(req.body);
  await advance(idParam(req), status, "admin");
  res.json({ ok: true });
});
admin.post("/orders/:id/invoice", async (req, res) => { res.json(await billLink(idParam(req), "admin")); });
const reasonBody = z.object({ reason: f.text("Reason", 200) });
admin.post("/vendor-orders/:id/cancel", async (req, res) => {
  await cancelVendorOrder(idParam(req), "admin", reasonBody.parse(req.body).reason);
  res.json({ ok: true });
});
admin.post("/vendor-orders/:id/failed", async (req, res) => { await deliveryFailed(idParam(req), "admin", failedBody.parse(req.body)); res.json({ ok: true }); });
admin.post("/vendor-orders/:id/remove-items", async (req, res) => {
  await removeItems(idParam(req), "admin", removeBody.parse(req.body));
  res.json({ ok: true });
});
admin.post("/vendor-orders/:id/refund", async (req, res) => {
  const { reason, part } = reasonBody.extend({ part: z.object({ // left out = refund all that is left
    items: f.itemQtys,
    delivery: z.boolean() }).optional() }).parse(req.body);
  await refundDelivered(idParam(req), reason, part);
  res.json({ ok: true });
});
admin.get("/payments", async (req, res) => {
  const { status, page } = listQuery.parse(req.query);
  res.json(paged(await db.many(
    `SELECT p.id, p.amount, p.utr, p.status, p.note, p.created_at, p.reviewed_at, p.screenshot IS NOT NULL AS has_screenshot,
       'SM' || (100000 + p.order_id) AS order_code, u.phone, u.name FROM payments p JOIN orders o ON o.id=p.order_id JOIN users u ON u.id=o.user_id
     WHERE ($1='' OR p.status=$1) ORDER BY (p.status='submitted') DESC, p.id DESC LIMIT ${LIMIT + 1} OFFSET $2`, [status, (page - 1) * LIMIT])));
});
admin.get("/payments/:id/screenshot", async (req, res) => {
  const p = await db.one("SELECT screenshot FROM payments WHERE id=$1", [idParam(req)]);
  if (!p?.screenshot) throw notFound("Screenshot");
  await sendImage(res, p.screenshot, false);
});
admin.post("/payments/:id/review", async (req, res) => {
  const b = z.object({ approve: z.boolean(), note: f.optText(200) }).refine((x) => x.approve || x.note, "Give a reason for rejecting").parse(req.body);
  await reviewPayment(idParam(req), res.locals.admin.id, b.approve, b.note);
  res.json({ ok: true });
});
admin.get("/refunds", async (req, res) => {
  const { status, page } = listQuery.parse(req.query);
  res.json(paged(await db.many(
    `SELECT r.*, 'SM' || (100000 + o.id) AS order_code, o.payment_method, o.payment_status, u.phone, u.name, u.refund_upi, v.store_name
     FROM refunds r JOIN vendor_orders vo ON vo.id=r.vendor_order_id JOIN orders o ON o.id=vo.order_id JOIN users u ON u.id=o.user_id JOIN vendors v ON v.id=vo.vendor_id
     WHERE ($1='' OR r.status=$1) ORDER BY (r.status='pending') DESC, r.id DESC LIMIT ${LIMIT + 1} OFFSET $2`, [status, (page - 1) * LIMIT])));
});
admin.post("/refunds/:id/resolve", async (req, res) => {
  const b = z.object({ status: z.enum(["processed", "dismissed"]), reference: f.text("Reference / reason", 200) }).parse(req.body);
  await resolveRefund(idParam(req), b.status, b.reference);
  res.json({ ok: true });
});
/** An online payment goes back through Razorpay, without anyone typing a UPI ID. */
admin.post("/refunds/:id/online", async (req, res) => { await refundOnline(idParam(req)); res.json({ ok: true }); });

/* ---------- problems customers report ---------- */
admin.get("/problems", async (req, res) => {
  const { status, page } = listQuery.parse(req.query);
  res.json(paged(await complaintList(status, LIMIT + 1, (page - 1) * LIMIT)));
});
admin.get("/vendor-orders/:id/pickup-photo", async (req, res) => { await sendImage(res, await pickupPhoto(idParam(req)), false); });
admin.get("/problems/:id/photo", async (req, res) => { await sendImage(res, await complaintPhoto(idParam(req)), false); });
admin.post("/problems/:id/close", async (req, res) => {
  const b = z.object({ status: z.enum(["solved", "declined"]), reply: f.text("Answer", 500) }).parse(req.body);
  await closeComplaint(idParam(req), b.status, b.reply);
  res.json({ ok: true });
});

/* ---------- returns ---------- */
admin.get("/returns", async (req, res) => {
  const { status, page } = listQuery.parse(req.query);
  res.json(paged(await returnList(status, LIMIT + 1, (page - 1) * LIMIT)));
});
admin.get("/returns/:id/photo", async (req, res) => { await sendImage(res, await returnPhoto(idParam(req)), false); });
admin.post("/returns/:id/approve", async (req, res) => { await moveReturn(idParam(req), "approved"); res.json({ ok: true }); });
admin.post("/returns/:id/collect", async (req, res) => { await moveReturn(idParam(req), "collected"); res.json({ ok: true }); });
admin.post("/returns/:id/replace", async (req, res) => { await finishReplacement(idParam(req)); res.json({ ok: true }); });
admin.post("/returns/:id/refund", async (req, res) => { await refundReturn(idParam(req)); res.json({ ok: true }); });
admin.post("/returns/:id/decline", async (req, res) => { await declineReturn(idParam(req), declineBody.parse(req.body).reply); res.json({ ok: true }); });

/* ---------- delivery people of Sukoon Mart ---------- */
/** With a vendor also that shop's own, to choose from for one of its orders. */
admin.get("/riders", async (req, res) => {
  const vendorId = z.coerce.number().int().positive().optional().parse(req.query.vendorId || undefined), ours = await riderList(null);
  if (!vendorId) return void res.json(ours);
  const all: Row[] = [...ours, ...(await riderList(vendorId)).map((r) => ({ ...r, ofShop: true }))];
  res.json(all.filter((r) => r.isActive));
});
admin.post("/riders", async (req, res) => { await addRider(null, riderBody.parse(req.body)); res.status(201).json({ ok: true }); });
admin.post("/riders/:id/active", async (req, res) => { await setRiderActive(idParam(req), null, riderChange.parse(req.body).isActive); res.json({ ok: true }); });
admin.post("/riders/:id/cash", async (req, res) => { await takeCash(idParam(req), null, cashBody.parse(req.body).amount); res.json({ ok: true }); });
admin.post("/riders/:id/rate", async (req, res) => { await setRate(idParam(req), null, rateBody.parse(req.body).payPerDelivery); res.json({ ok: true }); });
admin.post("/riders/:id/pay", async (req, res) => { await payRider(idParam(req), null, payBody.parse(req.body)); res.json({ ok: true }); });
admin.post("/vendor-orders/:id/waive-arrival", async (req, res) => { await waiveArrival(idParam(req), waiveBody.parse(req.body).reason); res.json({ ok: true }); });
admin.post("/vendor-orders/:id/rider", async (req, res) => { await assignRider(idParam(req), assignBody.parse(req.body).riderId); res.json({ ok: true }); });

/* ---------- coupons, banners, delivery times, reviews ---------- */
admin.get("/coupons", async (_req, res) => { res.json(await couponList()); });
admin.post("/coupons", async (req, res) => { res.status(201).json(await addCoupon(couponBody.parse(req.body))); });
admin.put("/coupons/:id", async (req, res) => { mustChange(await editCoupon(idParam(req), couponBody.parse(req.body)), "Coupon"); res.json({ ok: true }); });
admin.delete("/coupons/:id", async (req, res) => { mustChange(await db.run("DELETE FROM coupons WHERE id=$1", [idParam(req)]), "Coupon"); res.json({ ok: true }); });

admin.get("/banners", async (_req, res) => { res.json(await bannerList()); });
admin.post("/banners", async (req, res) => { res.status(201).json(await addBanner(bannerBody.parse(req.body))); });
admin.put("/banners/:id", async (req, res) => { mustChange(await editBanner(idParam(req), bannerBody.parse(req.body)), "Banner"); res.json({ ok: true }); });
admin.delete("/banners/:id", async (req, res) => { mustChange(await db.run("DELETE FROM banners WHERE id=$1", [idParam(req)]), "Banner"); res.json({ ok: true }); });

admin.get("/slots", async (_req, res) => { res.json(await db.many("SELECT id, to_char(start_time,'HH24:MI') AS start_time, to_char(end_time,'HH24:MI') AS end_time, max_orders, is_active FROM delivery_slots ORDER BY start_time, id")); });
admin.post("/slots", async (req, res) => { const b = slotBody.parse(req.body); res.status(201).json(await db.one("INSERT INTO delivery_slots (start_time, end_time, max_orders, is_active) VALUES ($1,$2,$3,$4) RETURNING id", [b.startTime, b.endTime, b.maxOrders, b.isActive])); });
admin.put("/slots/:id", async (req, res) => {
  const b = slotBody.parse(req.body);
  mustChange(await db.run("UPDATE delivery_slots SET start_time=$2, end_time=$3, max_orders=$4, is_active=$5 WHERE id=$1", [idParam(req), b.startTime, b.endTime, b.maxOrders, b.isActive]), "Delivery time");
  res.json({ ok: true });
});
admin.delete("/slots/:id", async (req, res) => { mustChange(await db.run("DELETE FROM delivery_slots WHERE id=$1", [idParam(req)]), "Delivery time"); res.json({ ok: true }); });

admin.get("/reviews", async (req, res) => { const { q, status, page } = listQuery.parse(req.query); res.json(paged(await reviewList(like(q), status, LIMIT + 1, (page - 1) * LIMIT))); });
admin.post("/reviews/:id/hide", async (req, res) => { await hideReview(idParam(req), z.object({ hidden: z.boolean() }).parse(req.body).hidden); res.json({ ok: true }); });

/* ---------- crashes of the app ---------- */
admin.get("/crashes", async (req, res) => { const { page } = listQuery.parse(req.query); res.json(paged(await crashList(LIMIT + 1, (page - 1) * LIMIT))); });
admin.post("/crashes/forget", async (req, res) => {
  mustChange(await forgetCrash(z.object({ fingerprint: z.string().regex(/^[0-9a-f]{16}$/) }).parse(req.body).fingerprint), "Crash");
  res.json({ ok: true });
});

/* ---------- GST reports ---------- */
const reportQuery = z.object({ month: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, "Choose a month"), seller: z.union([z.enum(["mine", "all"]), z.coerce.number().int().positive()]).default("mine") });
admin.get("/gst", async (req, res) => { const q = reportQuery.parse(req.query); res.json(await gstReport(q.month, q.seller)); });
const taxAmount = z.number().int().min(0).max(100_000_000_000); // paise; a month of purchases can be above the limit for one order
const taxAmounts = z.object({ igst: taxAmount, cgst: taxAmount, sgst: taxAmount });
admin.post("/gst/export", async (req, res) => {
  const b = reportQuery.extend({ file: z.enum(["bills", "hsn", "gstr8", "gstr1-json", "gstr3b-json", "gstr8-json"]), credit: taxAmounts.optional(), giveBack: taxAmounts.optional() }).parse(req.body);
  const none = { igst: 0, cgst: 0, sgst: 0 };
  if (b.file === "gstr1-json" || b.file === "gstr3b-json" || b.file === "gstr8-json") {
    const { name, file, notes } = b.file === "gstr1-json" ? await gstr1(b.month, b.seller) : b.file === "gstr3b-json" ? await gstr3b(b.month, b.seller, b.credit ?? none, b.giveBack ?? none) : await gstr8(b.month);
    return void res.json({ ...(await makeLink([], name, { type: "json", body: JSON.stringify(file) })), notes });
  }
  res.json({ ...(await makeLink([], `${b.file}-${b.month}.csv`, { type: "csv", body: reportCsv(b.file, await gstReport(b.month, b.seller)) })), notes: [] });
});
admin.get("/einvoices", async (_req, res) => { res.json(await einvoicesWaiting()); });
admin.post("/einvoices/file", async (req, res) => {
  const { name, file } = await einvoiceFile(z.object({ gstin: f.gstin }).parse(req.body).gstin);
  res.json(await makeLink([], name, { type: "json", body: JSON.stringify(file) }));
});
admin.post("/einvoices/numbers", async (req, res) => {
  res.json(await saveIrns(z.object({ codes: z.array(z.string().max(4000).regex(/^[\w-]+\.[\w-]+\.[\w-]+$/)).min(1, "No e-invoice QR codes found").max(40) }).parse(req.body).codes));
});
admin.get("/commission-bills", async (_req, res) => { res.json(await commissionBills(null)); });
admin.post("/commission-bills/:id/link", async (req, res) => { res.json(await commissionBillLink(idParam(req), null)); });

/* ---------- settings ---------- */
admin.get("/settings", async (_req, res) => {
  const s = await getSettings();
  res.json(res.locals.admin.role === "owner" ? s : { gstRates: s.gstRates }); // staff only need the rates, to edit a product
});
admin.get("/states", (_req, res) => { res.json(Object.entries(STATES)); });
admin.put("/settings", async (req, res) => {
  const b = z.object({
    commissionBps: f.bps, upiId: f.upi, upiName: f.text("UPI name", 60), upiQrUrl: f.image, codEnabled: z.boolean(), upiEnabled: z.boolean(),
    codCollector: z.enum(["vendor", "platform"]), paymentWindowMinutes: z.number().int().min(5).max(1440), supportPhone: z.union([z.literal(""), f.phone]),
    businessName: z.string().trim().max(120).optional(), businessAddress: z.string().trim().max(250).optional(), businessGstin: f.gstin.optional(), deliveryGstBps: f.bps.nullish(),
    deliverySac: z.string().trim().regex(/^\d{4,6}$/, "Enter the SAC code: 4 to 6 digits").optional(), gstRates: z.array(f.bps).min(1, "Enter at least one GST rate").max(12).optional(),
    commissionGstBps: f.bps.nullish(), commissionSac: z.string().trim().regex(/^\d{4,6}$/, "Enter the SAC code: 4 to 6 digits").optional(),
    tcsMode: z.enum(["off", "collected", "all"]).optional(), tcsBps: z.number().int().min(0).max(200, "TCS can be at most 2%").nullish(),
    einvoice: z.boolean().optional(), maxRadiusKm: z.number().int().min(1).max(100, "The normal limit can be at most 100 km").nullish(),
    // Sent together, so that an empty "free above" or "my store" can mean "never" and "no limit".
    auto: z.object({ areas: z.boolean(), deliveryFee: f.paise, freeAbove: f.paise.nullable(), minOrder: f.paise, etaMinutes: z.number({ error: "Enter the delivery time" }).int().min(1).max(1440), ownRadiusKm: z.number().int().min(1).max(5000).nullable() }).optional(),
    deliveryCode: z.boolean().optional(), returnDays: z.number({ error: "Enter the days, or 0" }).int().min(0).max(60, "At most 60 days").optional(), supportWhatsapp: z.union([z.literal(""), f.phone]).optional(),
    cod: z.object({ phoneCheck: z.enum(["off", "cod", "all"]), maxOpen: z.number().int().min(1).max(50).nullable(), maxAmount: f.paise.min(1, "The highest cash order must be more than 0").nullable() }).optional(),
    versions: z.object({ min: z.number().int().min(1).max(1_000_000).nullable(), latest: z.number().int().min(1).max(1_000_000).nullable() })
      .refine((v) => v.min == null || (v.latest != null && v.latest >= v.min), "The oldest version that still works cannot be newer than the version on Google Play").optional(),
    accept: z.object({ remindMinutes: z.number({ error: "Enter when to remind the shop" }).int().min(1).max(240), cancelMinutes: z.number().int().min(2).max(1440).nullable() })
      .refine((a) => a.cancelMinutes == null || a.cancelMinutes > a.remindMinutes, "The shop must be reminded before the order is cancelled").optional(),
    alertEmail: z.union([z.literal(""), f.email]).optional(), smsLogin: z.boolean().optional(), pickupCheck: z.boolean().optional(),
    pickupMeters: z.number({ error: "Enter the metres" }).int().min(50, "At least 50 metres").max(5000, "At most 5000 metres").nullable().optional(),
    offers: z.object({ on: z.boolean(), km: z.number({ error: "Enter the kilometres" }).int().min(1).max(100, "At most 100 km") }).optional(),
    referral: z.object({ reward: f.paise, welcome: f.paise, minOrder: f.paise, walletMaxBps: z.number({ error: "Enter how much of an order the wallet can pay" }).int().min(0).max(9000, "The wallet can pay at most 90% of an order") }).optional(),
    tcsGstin: z.string().trim().toUpperCase().refine((s) => s === "" || isTcsGstin(s), "This TCS GSTIN is not valid. It has a C as the 14th character.").optional(),
  }).refine((s) => !s.upiEnabled || s.upiId, "Enter your UPI ID to accept UPI payments")
    .refine((s) => !s.businessGstin || (s.businessName && s.businessAddress && s.deliveryGstBps != null), "With a GSTIN, also fill in the business name, address and GST rate on delivery")
    .refine((s) => !s.tcsMode || s.tcsMode === "off" || s.tcsGstin, "To collect TCS you need a separate TCS registration. Enter its GSTIN.").parse(req.body);
  if (b.cod && b.cod.phoneCheck !== "off" && !(await smsReady())) throw badRequest("sms_not_ready", "Set up SMS first. Without it nobody can confirm a mobile number, so nobody could order.");
  if (b.smsLogin && !(await smsReady())) throw badRequest("sms_not_ready", "Set up SMS first. Without it nobody can get a code to log in.");
  await db.run(
    `UPDATE settings SET commission_bps=$1, upi_id=$2, upi_name=$3, upi_qr_url=$4, cod_enabled=$5, upi_enabled=$6, cod_collector=$7, payment_window_minutes=$8, support_phone=$9,
       business_name=coalesce($10,business_name), business_address=coalesce($11,business_address), business_gstin=coalesce($12,business_gstin),
       delivery_gst_bps=coalesce($13,delivery_gst_bps), delivery_sac=coalesce($14,delivery_sac), gst_rates=coalesce($15,gst_rates),
       commission_gst_bps=coalesce($16,commission_gst_bps), commission_sac=coalesce($17,commission_sac), tcs_mode=coalesce($18,tcs_mode), tcs_bps=coalesce($19,tcs_bps), tcs_gstin=coalesce($20,tcs_gstin),
       einvoice_from=CASE $21::boolean WHEN true THEN coalesce(einvoice_from, now()) WHEN false THEN NULL ELSE einvoice_from END, max_radius_km=coalesce($22,max_radius_km)`,
    [b.commissionBps, b.upiId, b.upiName, b.upiQrUrl ?? null, b.codEnabled, b.upiEnabled, b.codCollector, b.paymentWindowMinutes, b.supportPhone,
     b.businessName ?? null, b.businessAddress ?? null, b.businessGstin ?? null, b.deliveryGstBps ?? null, b.deliverySac ?? null, b.gstRates ? [...new Set(b.gstRates)].sort((x, y) => x - y) : null,
     b.commissionGstBps ?? null, b.commissionSac ?? null, b.tcsMode ?? null, b.tcsBps ?? null, b.tcsGstin ?? null, b.einvoice ?? null, b.maxRadiusKm ?? null]);
  if (b.auto) await db.run("UPDATE settings SET auto_areas=$1, auto_delivery_fee=$2, auto_free_above=$3, auto_min_order=$4, auto_eta_minutes=$5, own_radius_km=$6",
    [b.auto.areas, b.auto.deliveryFee, b.auto.freeAbove, b.auto.minOrder, b.auto.etaMinutes, b.auto.ownRadiusKm]);
  if (b.cod) await db.run("UPDATE settings SET phone_check=$1, cod_max_open=$2, cod_max_amount=$3", [b.cod.phoneCheck, b.cod.maxOpen, b.cod.maxAmount]);
  if (b.versions) await db.run("UPDATE settings SET min_app_version=$1, latest_app_version=$2", [b.versions.min, b.versions.latest]);
  if (b.deliveryCode != null) await db.run("UPDATE settings SET delivery_code_enabled=$1", [b.deliveryCode]);
  if (b.returnDays != null || b.supportWhatsapp != null) await db.run("UPDATE settings SET return_days=coalesce($1,return_days), support_whatsapp=coalesce($2,support_whatsapp)", [b.returnDays ?? null, b.supportWhatsapp ?? null]);
  if (b.accept) await db.run("UPDATE settings SET accept_remind_minutes=$1, accept_cancel_minutes=$2", [b.accept.remindMinutes, b.accept.cancelMinutes]);
  if (b.pickupCheck != null) await db.run("UPDATE settings SET pickup_check=$1", [b.pickupCheck]);
  if (b.pickupMeters !== undefined) await db.run("UPDATE settings SET pickup_meters=$1", [b.pickupMeters]);
  if (b.offers) await db.run("UPDATE settings SET offer_deliveries=$1, offer_km=$2", [b.offers.on, b.offers.km]);
  if (b.smsLogin != null) await db.run("UPDATE settings SET sms_login=$1", [b.smsLogin]);
  if (b.alertEmail != null) await db.run("UPDATE settings SET alert_email=$1", [b.alertEmail]);
  if (b.referral) await db.run("UPDATE settings SET referral_reward=$1, referral_welcome=$2, referral_min_order=$3, wallet_max_bps=$4", [b.referral.reward, b.referral.welcome, b.referral.minOrder, b.referral.walletMaxBps]);
  res.json(await getSettings());
});

/** Kept apart from the other settings, so that a blank here never stops those from being saved. */
admin.get("/legal", async (_req, res) => { res.json({ missing: missing(await getSettings()) }); });
admin.put("/legal", async (req, res) => { res.json({ missing: missing(await saveLegal(legalBody.parse(req.body))) }); });

/* ---------- SMS and online payment ---------- */
admin.get("/sms", async (_req, res) => { res.json(await smsStatus()); });
admin.put("/sms", async (req, res) => {
  const b = z.object({ authKey: z.string().trim().max(200).default(""), templateId: z.string().trim().regex(/^[A-Za-z0-9]{8,60}$/, "Enter the template ID from MSG91") }).parse(req.body);
  await saveSms(b.authKey, b.templateId);
  res.json(await smsStatus());
});
admin.post("/sms/test", adminLoginLimiter, async (req, res) => { await testSms(z.object({ phone: f.phone }).parse(req.body).phone); res.json({ ok: true }); });
admin.get("/maps", async (_req, res) => { res.json(await mapsStatus()); });
admin.put("/maps", async (req, res) => {
  await saveMaps(z.object({ apiKey: z.union([z.literal(""), z.string().trim().regex(/^[A-Za-z0-9_-]{30,100}$/, "Copy the whole key from Google")]) }).parse(req.body).apiKey);
  res.json(await mapsStatus());
});
admin.get("/gateway", async (_req, res) => { res.json(await gatewayStatus()); });
admin.put("/gateway", async (req, res) => {
  await saveGateway(z.object({ keyId: z.string().trim().regex(/^rzp_(test|live)_[A-Za-z0-9]{8,40}$/, "The key ID starts with rzp_live_ or rzp_test_"), keySecret: z.string().trim().max(100).default(""), enabled: z.boolean() }).parse(req.body));
  res.json(await gatewayStatus());
});

/* ---------- push notifications ---------- */
admin.get("/push", async (_req, res) => { res.json(await pushStatus()); });
admin.put("/push", async (req, res) => {
  const file = (name: string) => z.string({ error: `Choose the ${name} file` }).min(2, `Choose the ${name} file`).max(100_000);
  await savePush(z.object({ serviceAccount: file("private key"), googleServices: file("google-services.json") }).parse(req.body));
  res.json(await pushStatus());
});
admin.post("/push/test", async (req, res) => {
  await testPush(z.object({ phone: f.phone }).parse(req.body).phone);
  res.json({ ok: true });
});

/* ---------- outgoing email ---------- */
admin.get("/mail", async (_req, res) => { res.json(await mailStatus()); });
const mailBody = z.object({
  provider: z.enum(["brevo", "gmail", "smtp"]), fromEmail: f.email,
  smtpHost: z.string().trim().max(200).regex(/^[\w.\-]*$/, "Enter only the server name, e.g. smtp.example.com").default(""),
  smtpPort: z.number({ error: "Enter the port" }).int().min(1).max(65535).default(587), smtpUser: f.optText(200), secret: z.string().max(500).default(""),
});
admin.put("/mail", async (req, res) => {
  const { problem } = await saveMailSettings(mailBody.parse(req.body));
  res.json({ ...(await mailStatus()), problem });
});
admin.post("/mail/connect", async (req, res) => {
  await testConnection(mailBody.parse(req.body));
  res.json({ connected: true });
});
admin.post("/mail/test", async (req, res) => {
  const { to } = z.object({ to: f.email }).parse(req.body);
  if (!(await mailStatus()).configured) throw badRequest("mail_not_ready", "Save your email settings first");
  try { await sendMail(testEmail(to)); } catch (e) { console.error("test email failed", e); throw badRequest("mail_failed", mailProblem(e)); }
  res.json({ ok: true });
});

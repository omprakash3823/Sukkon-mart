import { Router, type Response } from "express";
import { z } from "zod";
import { db, type Row } from "../db.js";
import { badRequest, conflict, f, idParam, notFound } from "../lib/http.js";
import { requireApprovedVendor, requireUser, requireVendor } from "../services/auth.js";
import { complaintPhoto } from "../services/complaints.js";
import { billLink, chargesGst, commissionBillLink, commissionBills } from "../services/invoices.js";
import { mailAdmin, tellAdmin } from "../services/alerts.js";
import { flushPush, notify } from "../services/push.js";
import { advance, cancelVendorOrder, deliveryFailed, failedBody, getSettings, removeBody, removeItems, RETURNS } from "../services/orders.js";
import { acceptRange, applyForRange, rangeOf, setDeliveryKm, stopRange, withReach } from "../services/range.js";
import { importProducts } from "../services/productImport.js";
import { createProduct, deleteProduct, newProductBody, productBody, updateProduct, VENDOR_PRODUCT } from "../services/products.js";
import { finishReplacement, moveReturn, returnPhoto } from "../services/returns.js";
import { handOver, handoverBody, pickupPhoto } from "../services/pickup.js";
import { addRider, assignBody, assignRider, cashBody, payBody, payRider, rateBody, riderBody, riderChange, riderList, setRate, setRiderActive, takeCash } from "../services/riders.js";
import { imageUpload, savePublicImage, sendImage, sheetUpload } from "../services/storage.js";

export const vendor = Router();
vendor.use(requireUser);

const shopBody = z.object({
  storeName: f.text("Shop name", 80), ownerName: f.text("Owner name", 80), address: f.text("Shop address", 250), pincode: f.pincode,
  lat: f.lat, lng: f.lng, gstin: f.optText(15), fssai: f.optText(14), payoutUpi: f.upi.default(""),
  gstEnrolment: f.gstEnrolment.optional(), // left out by older apps
  bank: z.object({ holder: f.optText(80), account: f.bankAccount, ifsc: f.ifsc })
    .refine((b) => [b.holder, b.account, b.ifsc].every(Boolean) || ![b.holder, b.account, b.ifsc].some(Boolean), "Fill in the account holder, account number and IFSC, or none of them").optional(),
});
const shopValues = (b: z.infer<typeof shopBody>) =>
  [b.storeName, b.ownerName, b.address, b.pincode, b.lat ?? null, b.lng ?? null, b.gstin.toUpperCase(), b.fssai, b.payoutUpi, b.gstEnrolment ?? null, b.bank?.holder ?? null, b.bank?.account ?? null, b.bank?.ifsc ?? null];
/** Numbers saved before they were checked may stay as they are until someone edits them. */
function checkNumbers(b: z.infer<typeof shopBody>, old?: Row) {
  if (b.gstin.toUpperCase() !== old?.gstin) f.gstin.parse(b.gstin);
  if (b.fssai && b.fssai !== old?.fssai && !/^\d{14}$/.test(b.fssai)) throw badRequest("fssai", "An FSSAI licence number has 14 digits");
}
/** A shop that sells food may correct its number, but not remove it. */
async function keepFssai(b: { fssai: string }, old: Row) {
  if (!b.fssai && old.fssai && (await db.one("SELECT 1 FROM products p JOIN categories c ON c.id=p.category_id WHERE p.vendor_id=$1 AND NOT p.is_deleted AND c.is_food LIMIT 1", [old.id])))
    throw badRequest("fssai_missing", "You sell food, so the FSSAI number cannot be empty");
}

async function shopOf(userId: number) {
  const row = await db.one("SELECT v.*, shop_open(v) AS open_now, to_char(open_time,'HH24:MI') AS open_time, to_char(close_time,'HH24:MI') AS close_time FROM vendors v WHERE owner_user_id=$1", [userId]);
  if (!row) return null;
  const v = (await withReach([row]))[0]!;
  const s = await getSettings();
  return { ...v, effectiveCommissionBps: v.commissionBps ?? s.commissionBps, chargesGst: chargesGst(v), gstRates: s.gstRates, range: await rangeOf(v.id) };
}
vendor.get("/me", async (_req, res) => { res.json({ vendor: await shopOf(res.locals.user.id) }); });
vendor.post("/register", async (req, res) => {
  const b = shopBody.parse(req.body);
  checkNumbers(b);
  const uid = res.locals.user.id;
  // A rejected applicant may correct the details and apply again.
  const n = await db.run(
    `INSERT INTO vendors (store_name, owner_name, address, pincode, lat, lng, gstin, fssai, payout_upi, gst_enrolment, bank_holder, bank_account, bank_ifsc, owner_user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,coalesce($10,''),coalesce($11,''),coalesce($12,''),coalesce($13,''),$14)
     ON CONFLICT (owner_user_id) DO UPDATE SET store_name=$1, owner_name=$2, address=$3, pincode=$4, lat=$5, lng=$6, gstin=$7, fssai=$8,
       payout_upi=$9, gst_enrolment=coalesce($10,vendors.gst_enrolment), bank_holder=coalesce($11,vendors.bank_holder), bank_account=coalesce($12,vendors.bank_account), bank_ifsc=coalesce($13,vendors.bank_ifsc), status='pending', status_note='' WHERE vendors.status='rejected'`, [...shopValues(b), uid]);
  if (!n) throw conflict("already_registered", "You have already registered a shop");
  const news = `${b.storeName}, ${b.pincode}. Check it and approve or reject it`;
  await tellAdmin(db, { tag: `shop-${uid}`, title: "New shop to check", body: news });
  void flushPush();
  mailAdmin("New shop to check", news);
  res.status(201).json({ vendor: await shopOf(uid) });
});

vendor.use(requireVendor);
vendor.put("/me", async (req, res) => {
  const b = shopBody.parse(req.body), old: Row = res.locals.vendor;
  checkNumbers(b, old);
  await keepFssai(b, old);
  // The admin checked these before approving the shop, and they decide the tax on every bill.
  if (["approved", "suspended"].includes(old.status) && (b.gstin.toUpperCase() !== old.gstin || (b.gstEnrolment ?? old.gstEnrolment) !== old.gstEnrolment))
    throw conflict("gst_locked", "Only Sukoon Mart can change GST numbers after approval. Please contact support.");
  await db.run(
    `UPDATE vendors SET store_name=$1, owner_name=$2, address=$3, pincode=$4, lat=$5, lng=$6, gstin=$7, fssai=$8, payout_upi=$9, gst_enrolment=coalesce($10,gst_enrolment),
       bank_holder=coalesce($11,bank_holder), bank_account=coalesce($12,bank_account), bank_ifsc=coalesce($13,bank_ifsc) WHERE id=$14`,
    [...shopValues(b), res.locals.vendor.id]);
  if (b.payoutUpi !== old.payoutUpi || (b.bank && (b.bank.account !== old.bankAccount || b.bank.ifsc !== old.bankIfsc))) { // so that a stranger with the phone cannot do this unnoticed
    await notify(db, { userId: res.locals.user.id, side: "shop", tag: "payout-details", title: "Payout details changed", body: "If this was not you, change your password and contact support" });
    void flushPush();
  }
  res.json({ vendor: await shopOf(res.locals.user.id) });
});
vendor.post("/me/open", async (req, res) => {
  await db.run("UPDATE vendors SET is_open=$2 WHERE id=$1", [res.locals.vendor.id, z.object({ isOpen: z.boolean() }).parse(req.body).isOpen]);
  res.json({ vendor: await shopOf(res.locals.user.id) });
});

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time");
/** With hours the shop opens and closes by itself. Without them only the switch counts. */
vendor.post("/me/hours", async (req, res) => {
  const b = z.object({ opens: clock.nullable(), closes: clock.nullable() }).refine((x) => (x.opens == null) === (x.closes == null), "Choose both times")
    .refine((x) => x.opens == null || x.opens !== x.closes, "Opening and closing time cannot be the same").parse(req.body);
  await db.run("UPDATE vendors SET open_time=$2::time, close_time=$3::time WHERE id=$1", [res.locals.vendor.id, b.opens, b.closes]);
  await answer(res);
});

/* ---------- how far the shop delivers ---------- */
const km = z.number({ error: "Enter the distance in km" }).int("Enter whole kilometres").min(1).max(500, "That is too far");
const answer = async (res: Response) => { res.json({ vendor: await shopOf(res.locals.user.id) }); };
vendor.post("/me/distance", async (req, res) => {
  await setDeliveryKm(res.locals.vendor.id, z.object({ km }).parse(req.body).km);
  await answer(res);
});
vendor.post("/me/range", requireApprovedVendor, async (req, res) => {
  const b = z.object({ km, reason: f.optText(300) }).parse(req.body);
  await applyForRange(res.locals.vendor.id, b.km, b.reason);
  await answer(res);
});
vendor.post("/me/range/:id/accept", requireApprovedVendor, async (req, res) => {
  const b = z.object({ km, monthlyFee: f.paise }).parse(req.body);
  await acceptRange(idParam(req), res.locals.vendor.id, b.km, b.monthlyFee);
  await answer(res);
});
vendor.post("/me/range/:id/stop", async (req, res) => {
  await stopRange(idParam(req), "Stopped by the shop", res.locals.vendor.id);
  await answer(res);
});

vendor.get("/dashboard", async (_req, res) => {
  res.json(await db.one(
    `SELECT
      (SELECT count(*) FROM vendor_orders WHERE vendor_id=$1 AND status='placed') AS new_orders,
      (SELECT count(*) FROM vendor_orders WHERE vendor_id=$1 AND status IN ('accepted','packed','out_for_delivery')) AS active_orders,
      (SELECT count(*) FROM products WHERE vendor_id=$1 AND NOT is_deleted) AS products,
      (SELECT count(*) FROM products WHERE vendor_id=$1 AND NOT is_deleted AND stock <= 5) AS low_stock,
      (SELECT coalesce(sum(net_sales),0) FROM vendor_orders WHERE vendor_id=$1 AND status='delivered'
         AND (delivered_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS today_sales,
      (SELECT coalesce(sum(net_sales),0) FROM vendor_orders WHERE vendor_id=$1 AND status='delivered' AND delivered_at > now() - interval '7 days') AS week_sales,
      (SELECT coalesce(sum(net_sales),0) FROM vendor_orders WHERE vendor_id=$1 AND status='delivered' AND delivered_at > now() - interval '30 days') AS month_sales,
      (SELECT count(*) FROM vendor_orders WHERE vendor_id=$1 AND status='delivered' AND delivered_at > now() - interval '30 days') AS month_orders,
      (SELECT coalesce(sum(amount) FILTER (WHERE type IN ('sale','sale_reversal')),0) FROM vendor_ledger WHERE vendor_id=$1) AS total_sales,
      (SELECT coalesce(-sum(amount) FILTER (WHERE type LIKE 'commission%'),0) FROM vendor_ledger WHERE vendor_id=$1) AS total_commission,
      (SELECT coalesce(sum(amount) FILTER (WHERE type LIKE 'sale%' OR type LIKE 'commission%'),0) FROM vendor_ledger WHERE vendor_id=$1) AS total_earnings,
      (SELECT coalesce(sum(amount),0) FROM vendor_ledger WHERE vendor_id=$1) AS balance`, [res.locals.vendor.id]));
});
vendor.get("/ledger", async (req, res) => {
  const page = f.page.parse(req.query.page);
  const rows = await db.many(
    `SELECT l.id, l.type, l.amount, l.note, l.created_at, 'SM' || (100000 + vo.order_id) AS order_code
     FROM vendor_ledger l LEFT JOIN vendor_orders vo ON vo.id = l.vendor_order_id WHERE l.vendor_id=$1 ORDER BY l.id DESC LIMIT 51 OFFSET $2`,
    [res.locals.vendor.id, (page - 1) * 50]);
  res.json({ items: rows.slice(0, 50), hasMore: rows.length > 50 });
});

/** What you billed this shop for commission, one per month. */
vendor.get("/commission-bills", async (_req, res) => { res.json(await commissionBills(res.locals.vendor.id)); });
vendor.post("/commission-bills/:id/link", async (req, res) => { res.json(await commissionBillLink(idParam(req), res.locals.vendor.id)); });

/* ---------- products ---------- */
vendor.get("/products", async (_req, res) => {
  res.json(await db.many(`SELECT ${VENDOR_PRODUCT} FROM products WHERE vendor_id=$1 AND NOT is_deleted ORDER BY name, id`, [res.locals.vendor.id]));
});
vendor.post("/products", requireApprovedVendor, async (req, res) => {
  res.status(201).json(await createProduct(res.locals.vendor.id, newProductBody.parse(req.body)));
});
vendor.put("/products/:id", requireApprovedVendor, async (req, res) => {
  res.json(await updateProduct(idParam(req), res.locals.vendor.id, productBody.parse(req.body)));
});
/** The file is sent twice: first with check=true to see what would happen, then to save it. */
vendor.post("/products/import", requireApprovedVendor, sheetUpload, async (req, res) => {
  if (!req.file) throw badRequest("no_file", "Please choose a file");
  res.json(await importProducts(res.locals.vendor.id, req.file.buffer, req.query.check === "true"));
});
/** Adjusts by a delta so a sale that happens meanwhile is not overwritten. */
vendor.post("/products/:id/stock", requireApprovedVendor, async (req, res) => {
  const { delta } = z.object({ delta: z.number().int().min(-100_000).max(100_000) }).parse(req.body);
  const row = await db.one(
    `UPDATE products SET stock = greatest(0, stock + $3), updated_at=now() WHERE id=$1 AND vendor_id=$2 AND NOT is_deleted RETURNING ${VENDOR_PRODUCT}`,
    [idParam(req), res.locals.vendor.id, delta]);
  if (!row) throw notFound("Product");
  res.json(row);
});
vendor.delete("/products/:id", async (req, res) => {
  await deleteProduct(idParam(req), res.locals.vendor.id);
  res.json({ ok: true });
});
vendor.post("/uploads", requireApprovedVendor, imageUpload, async (req, res) => {
  res.status(201).json({ url: await savePublicImage(req.file) });
});

/* ---------- orders: unpaid UPI orders stay hidden until the admin verifies payment ---------- */
const ORDER_SQL = `SELECT vo.*, 'SM' || (100000 + o.id) AS code, o.address, o.note, o.buyer_gstin, o.buyer_name, o.payment_method, o.payment_status,
    CASE WHEN o.payment_method='cod' THEN vo.total ELSE 0 END AS collect_cash,
    (vo.delivery_code IS NOT NULL AND (SELECT delivery_code_enabled FROM settings)) AS needs_code, o.slot_start, o.slot_end, o.coupon_code, ${RETURNS} AS returns,
    (SELECT json_build_object('id', d.id, 'name', d.name, 'phone', du.phone, 'own', d.vendor_id IS NOT NULL) FROM riders d JOIN users du ON du.id=d.user_id WHERE d.id=vo.delivery_partner_id) AS rider,
    (vo.status='packed' AND vo.delivery_partner_id IS NOT NULL AND (SELECT pickup_check FROM settings)) AS needs_pickup, vo.pickup_photo IS NOT NULL AS has_pickup_photo,
    CASE WHEN vo.delivery_partner_id IS NULL AND vo.status IN ('accepted','packed') THEN (SELECT count(*) FROM delivery_offers f WHERE f.vendor_order_id=vo.id AND NOT f.declined) ELSE 0 END AS asked,
    (SELECT json_agg(i ORDER BY i.id) FROM order_items i WHERE i.vendor_order_id = vo.id) AS items,
    (SELECT json_agg(m ORDER BY m.id) FROM order_removals m WHERE m.vendor_order_id = vo.id) AS removals,
    (SELECT json_agg(c ORDER BY c.id) FROM (SELECT id, kind, detail, status, reply, created_at, photo IS NOT NULL AS has_photo FROM complaints WHERE vendor_order_id = vo.id) c) AS complaints
  FROM vendor_orders vo JOIN orders o ON o.id = vo.order_id WHERE vo.vendor_id=$1
    AND (vo.status <> 'awaiting_payment') AND (o.payment_method = 'cod' OR o.payment_status = 'verified')`;
/** The shop must get the codes from the customer and the delivery person, never from us. */
const withoutCode = ({ deliveryCode: _code, pickupCode: _pickup, pickupPhoto: _photo, ...o }: Row): Row => o;
const oneOrder = async (vendorId: number, id: number) => {
  const o = await db.one(`${ORDER_SQL} AND vo.id=$2`, [vendorId, id]);
  if (!o) throw notFound("Order");
  return withoutCode(o);
};
const TABS: Record<string, string> = {
  new: "'placed'", active: "'accepted','packed','out_for_delivery'", done: "'delivered','cancelled','refunded'",
};
vendor.get("/orders", async (req, res) => {
  const q = z.object({ tab: z.enum(["new", "active", "done"]).default("new"), page: f.page }).parse(req.query);
  const rows = await db.many(`${ORDER_SQL} AND vo.status IN (${TABS[q.tab]}) ORDER BY vo.id DESC LIMIT 31 OFFSET $2`, [res.locals.vendor.id, (q.page - 1) * 30]);
  res.json({ items: rows.slice(0, 30).map(withoutCode), hasMore: rows.length > 30 });
});
vendor.get("/problems/:id/photo", async (req, res) => { await sendImage(res, await complaintPhoto(idParam(req), { vendorId: res.locals.vendor.id }), false); });
vendor.get("/orders/:id", async (req, res) => { res.json(await oneOrder(res.locals.vendor.id, idParam(req))); });
/** The shop's own bill only. The delivery bill is the platform's. */
vendor.post("/orders/:id/invoice", async (req, res) => {
  const vo = await oneOrder(res.locals.vendor.id, idParam(req));
  res.json(await billLink(vo.orderId, "vendor", vo.id));
});
vendor.post("/orders/:id/status", async (req, res) => {
  const { status, code } = z.object({ status: z.enum(["accepted", "packed", "out_for_delivery", "delivered"]), code: z.string().trim().max(10).nullish() }).parse(req.body);
  await advance(idParam(req), status, "vendor", res.locals.vendor.id, code);
  res.json(await oneOrder(res.locals.vendor.id, idParam(req)));
});
/** Gives the goods to the delivery person, who shows the code. */
vendor.post("/orders/:id/handover", async (req, res) => {
  await handOver(idParam(req), res.locals.vendor.id, handoverBody.parse(req.body).code);
  res.json(await oneOrder(res.locals.vendor.id, idParam(req)));
});
vendor.get("/orders/:id/pickup-photo", async (req, res) => { await sendImage(res, await pickupPhoto(idParam(req), res.locals.vendor.id), false); });
vendor.post("/orders/:id/failed", async (req, res) => {
  await deliveryFailed(idParam(req), "vendor", failedBody.parse(req.body), res.locals.vendor.id);
  res.json(await oneOrder(res.locals.vendor.id, idParam(req)));
});
vendor.post("/orders/:id/remove-items", async (req, res) => {
  await removeItems(idParam(req), "vendor", removeBody.parse(req.body), res.locals.vendor.id);
  res.json(await oneOrder(res.locals.vendor.id, idParam(req)));
});
vendor.post("/orders/:id/cancel", async (req, res) => {
  const { reason } = z.object({ reason: f.text("Reason", 200) }).parse(req.body);
  await cancelVendorOrder(idParam(req), "vendor", reason, res.locals.vendor.id);
  res.json(await oneOrder(res.locals.vendor.id, idParam(req)));
});


/* ---------- the shop's own delivery people ---------- */
const riders = async (res: Response) => { res.json(await riderList(res.locals.vendor.id)); };
vendor.get("/riders", async (_req, res) => { await riders(res); });
vendor.post("/riders", requireApprovedVendor, async (req, res) => { await addRider(res.locals.vendor.id, riderBody.parse(req.body)); await riders(res); });
vendor.post("/riders/:id/active", async (req, res) => { await setRiderActive(idParam(req), res.locals.vendor.id, riderChange.parse(req.body).isActive); await riders(res); });
vendor.post("/riders/:id/cash", async (req, res) => { await takeCash(idParam(req), res.locals.vendor.id, cashBody.parse(req.body).amount); await riders(res); });
vendor.post("/riders/:id/rate", async (req, res) => { await setRate(idParam(req), res.locals.vendor.id, rateBody.parse(req.body).payPerDelivery); await riders(res); });
vendor.post("/riders/:id/pay", async (req, res) => { await payRider(idParam(req), res.locals.vendor.id, payBody.parse(req.body)); await riders(res); });
vendor.post("/orders/:id/rider", async (req, res) => {
  await assignRider(idParam(req), assignBody.parse(req.body).riderId, res.locals.vendor.id);
  res.json(await oneOrder(res.locals.vendor.id, idParam(req)));
});

/* ---------- returns ---------- */
vendor.get("/returns/:id/photo", async (req, res) => { await sendImage(res, await returnPhoto(idParam(req), res.locals.vendor.id), false); });
vendor.post("/returns/:id/status", async (req, res) => {
  const { status } = z.object({ status: z.enum(["approved", "collected", "done"]) }).parse(req.body), id = idParam(req);
  if (status === "done") await finishReplacement(id, res.locals.vendor.id); else await moveReturn(id, status, res.locals.vendor.id);
  res.json({ ok: true });
});

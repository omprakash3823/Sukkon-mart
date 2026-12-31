import { randomInt } from "node:crypto";
import { db, tx as plainTx, type Db, type Row } from "../db.js";
import { z } from "zod";
import { badRequest, conflict, f, notFound } from "../lib/http.js";
import { addedTax, slice } from "../lib/gst.js";
import { allocate, commissionOf } from "../lib/money.js";
import { optionLabel, productsByIds } from "./catalog.js";
import { applyCoupon, type Applied } from "./coupons.js";
import { serve, type Point } from "./range.js";
import { bookTcs, creditBills, issueBills, returnTcs, TOO_OLD } from "./invoices.js";
import { assertMayOrder } from "./phone.js";
import { mailAdmin, tellAdmin } from "./alerts.js";
import { offerAround } from "./offers.js";
import { flushPush, notify } from "./push.js";
import { slotText, takeSlot } from "./slots.js";
import { balanceOf, rewardReferral, usable, walletEntry } from "./wallet.js";

export type Actor = "customer" | "vendor" | "admin" | "system" | "rider";
/** The same limit as on the shop's dashboard. */
const LOW_STOCK = 5;
export type CartLine = { productId: number; qty: number };

export const getSettings = async (t: Db = db): Promise<Row> => (await t.one("SELECT * FROM settings WHERE id=1"))!;

/** Every change here may queue notifications, so they go out as soon as it is saved. */
async function tx<T>(fn: (t: Db) => Promise<T>): Promise<T> {
  const result = await plainTx(fn);
  void flushPush();
  return result;
}

/* ---------- who hears about what ---------- */
const rs = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const codeOf = (orderId: number) => `SM${100000 + orderId}`;
async function tellCustomer(t: Db, vo: Row, title: string, body: string) {
  const o = (await t.one("SELECT o.user_id, v.store_name FROM orders o, vendors v WHERE o.id=$1 AND v.id=$2", [vo.orderId, vo.vendorId]))!;
  await notify(t, { userId: o.userId, side: "customer", orderId: vo.orderId, tag: `order-${vo.id}`, title, body: `${codeOf(vo.orderId)} from ${o.storeName}${body && `: ${body}`}` });
}
export async function tellShop(t: Db, vo: Row, title: string, body: string, ring = false) {
  const v = (await t.one("SELECT owner_user_id FROM vendors WHERE id=$1", [vo.vendorId]))!;
  await notify(t, { userId: v.ownerUserId, side: "shop", orderId: vo.orderId, tag: `shop-order-${vo.id}`, title, body: `${codeOf(vo.orderId)} · ${body}`, ring });
}
/** What a customer reads about a refund. We can only send money back when we know where: an online payment goes back by itself. */
async function refundNews(t: Db, order: Row, amount: number): Promise<string> {
  const known = order.paymentMethod === "online" || (await t.one("SELECT refund_upi FROM users WHERE id=$1", [order.userId]))?.refundUpi;
  return known ? `Your refund of ${rs(amount)} is being processed` : `Open the order and add your UPI ID, so we can send your refund of ${rs(amount)}`;
}
/**
 * The order has reached the shop: ring there, and start the time it has to accept.
 * An order for later that comes while the shop is closed only rings when it opens; chaseShops then calls this again.
 */
async function startWaiting(t: Db, voId: number) {
  const later = await t.one(
    `UPDATE vendor_orders vo SET ring_at = shop_opens_next(v) FROM vendors v, orders o
     WHERE vo.id=$1 AND v.id=vo.vendor_id AND o.id=vo.order_id AND o.slot_start IS NOT NULL AND shop_opens_next(v) IS NOT NULL RETURNING vo.*, o.slot_start, o.slot_end`, [voId]);
  if (later) return tellShop(t, later, "New order for later", `Deliver ${slotText(later)}. We remind you when your shop opens`);
  const vo = (await t.one(
    `UPDATE vendor_orders vo SET ring_at = NULL, remind_at = now() + make_interval(mins => s.accept_remind_minutes), accept_by = now() + make_interval(mins => s.accept_cancel_minutes)
     FROM settings s WHERE vo.id=$1 RETURNING vo.*`, [voId]))!;
  const { n, method, ...o } = (await t.one("SELECT (SELECT sum(qty) FROM order_items WHERE vendor_order_id=$1) AS n, payment_method AS method, slot_start, slot_end FROM orders WHERE id=$2", [voId, vo.orderId]))!;
  await tellShop(t, vo, "New order", `${n} item${n === 1 ? "" : "s"} · ${rs(vo.subtotal)} · ${method === "cod" ? "Cash on delivery" : method === "online" ? "Paid online" : "Paid by UPI"}${o.slotStart ? ` · Deliver ${slotText(o)}` : ""}`, true);
}
const PROGRESS: Record<string, [string, string]> = {
  accepted: ["Order accepted", "The shop is getting it ready"], packed: ["Order packed", "It will leave soon"],
  out_for_delivery: ["On the way", "Your order is out for delivery"], delivered: ["Delivered", "Thank you for shopping with us"],
};

export type QuoteOptions = { coupon?: { code: string; userId: number | null; lock?: boolean }; slotStart?: Date | null; wallet?: { userId: number; use: boolean } };
/** Prices a cart from the database. The app only ever sends product ids and quantities. */
export async function quote(pincode: string, point: Point | null, lines: CartLine[], t: Db = db, { coupon, slotStart, wallet }: QuoteOptions = {}) {
  const { area, shops } = await serve(pincode, point, t);
  if (!area) throw badRequest("not_serviceable", "We do not deliver to this pincode yet");
  const found = new Map((await productsByIds(lines.map((l) => l.productId), shops, t)).map((p) => [p.id, p]));
  // A shop that is closed now can still take an order for a time when it is open.
  const openThen = new Set(slotStart ? (await t.many("SELECT v.id FROM vendors v WHERE v.id = ANY($1) AND shop_open_at(v, $2)", [shops, slotStart])).map((v) => v.id) : []);
  const buyer = coupon?.userId ?? wallet?.userId, limited = [...found.values()].filter((p) => p.maxPerCustomer).map((p) => p.id);
  // Several small orders on one day count together. What was cancelled or sent back does not count.
  const today = new Map(buyer && limited.length ? (await t.many(
    `SELECT i.product_id, sum(i.qty - i.refunded_qty) AS n FROM order_items i JOIN vendor_orders vo ON vo.id=i.vendor_order_id JOIN orders o ON o.id=vo.order_id
     WHERE o.user_id=$1 AND i.product_id = ANY($2) AND vo.status NOT IN ('cancelled','refunded') AND (o.created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
     GROUP BY i.product_id`, [buyer, limited])).map((r) => [r.productId as number, Number(r.n)]) : []);
  const items = lines.map(({ productId, qty }) => {
    const p = found.get(productId), closed = !!p && !p.vendorOpen && !openThen.has(p.vendorId);
    const problem = !p ? "No longer available here"
      : closed && slotStart && p.vendorTakesLater ? "Store is closed at this delivery time"
      : closed ? `Store is closed${p.opensAt ? `, opens at ${p.opensAt}` : ""}`
      : p.stock === 0 ? "Out of stock"
      : p.maxPerCustomer && qty + (today.get(p.id) ?? 0) > p.maxPerCustomer
        ? today.get(p.id) ? `Only ${p.maxPerCustomer} per customer a day, you already ordered ${today.get(p.id)}` : `Only ${p.maxPerCustomer} per customer a day`
      : p.stock < qty ? `Only ${p.stock} left` : null;
    return { productId, qty, product: p ?? null, lineTotal: p ? p.price * qty : 0, problem, later: closed && p.vendorTakesLater && p.stock >= qty };
  });
  const ok = items.filter((i) => !i.problem || i.later); // what only waits for a delivery time already counts in the bill
  const subtotal = ok.reduce((a, i) => a + i.lineTotal, 0);
  const savings = ok.reduce((a, i) => a + (i.product as Row).mrp * i.qty - i.lineTotal, 0);
  const deliveryFee = subtotal === 0 || (area.freeAbove != null && subtotal >= area.freeAbove) ? 0 : area.deliveryFee;
  const applied: Applied | null = coupon?.code && subtotal ? await applyCoupon(t, coupon.code, subtotal, coupon.userId, coupon.lock) : null, discount = applied?.discount ?? 0;
  const settings = await getSettings(t), canUse = wallet ? usable(await balanceOf(t, wallet.userId), subtotal - discount, settings) : 0, paidByWallet = wallet?.use ? canUse : 0;
  const total = subtotal + deliveryFee - discount - paidByWallet, codTooMuch = settings.codEnabled && settings.codMaxAmount != null && total > settings.codMaxAmount;
  return {
    items, subtotal, savings: savings + discount, deliveryFee, discount, coupon: applied && { code: applied.code, problem: applied.problem }, couponId: applied?.id ?? null, wallet: paidByWallet, walletUsable: canUse, total,
    needsSlot: items.some((i) => i.later),
    minOrder: area.minOrder, freeAbove: area.freeAbove, etaMinutes: area.etaMinutes,
    codEnabled: settings.codEnabled && !codTooMuch, codLimit: codTooMuch ? settings.codMaxAmount : null, upiEnabled: settings.upiEnabled, onlineEnabled: settings.onlineEnabled,
    canCheckout: items.length > 0 && items.every((i) => !i.problem) && subtotal >= area.minOrder,
  };
}

/** How a sale is divided between the shop, your commission and the GST on it. */
function splitSale(subtotal: number, bps: number, gstBps: number | null) {
  const commission = commissionOf(subtotal, bps);
  const commissionGst = Math.min(addedTax(commission, gstBps ?? 0), 2 * Math.floor((subtotal - commission) / 2)); // never more than the shop earns
  return { commission, commissionGst, vendorEarning: subtotal - commission - commissionGst };
}

export async function placeOrder(userId: number, o: {
  addressId: number; items: CartLine[]; paymentMethod: "cod" | "upi" | "online"; expectedTotal: number; idempotencyKey: string; note: string; couponCode?: string; useWallet?: boolean; slot?: { id: number; date: string } | null; buyerGstin: string; buyerName: string; buyerAddress: string;
}): Promise<number> {
  return tx(async (t) => {
    // A double tap or a network retry returns the first order instead of creating a second one.
    await t.run("SELECT pg_advisory_xact_lock($1, hashtext($2))", [userId, o.idempotencyKey]);
    const existing = await t.one("SELECT id FROM orders WHERE user_id=$1 AND idempotency_key=$2", [userId, o.idempotencyKey]);
    if (existing) return existing.id;

    // Waits for, or holds up, an account deletion that happens at the same moment.
    if (!(await t.one("SELECT 1 FROM users WHERE id=$1 AND NOT is_blocked FOR NO KEY UPDATE", [userId]))) throw notFound("Account");
    const address = await t.one(
      "SELECT label, recipient, phone, line1, landmark, city, pincode, lat, lng, area FROM addresses WHERE id=$1 AND user_id=$2", [o.addressId, userId]);
    if (!address) throw notFound("Address");
    const settings = await getSettings(t);
    if (!{ cod: settings.codEnabled, upi: settings.upiEnabled && settings.upiId, online: settings.onlineEnabled }[o.paymentMethod])
      throw badRequest("payment_method", "This payment method is not available right now");

    const slot = await takeSlot(t, o.slot);

    // Lock products in id order (no deadlocks), so price and stock cannot move under us.
    const ids = o.items.map((i) => i.productId).sort((a, b) => a - b);
    await t.many("SELECT id FROM products WHERE id = ANY($1) ORDER BY id FOR UPDATE", [ids]);
    const q = await quote(address.pincode, address.lat != null && address.lng != null ? { lat: address.lat, lng: address.lng } : null, o.items, t, {
      coupon: o.couponCode ? { code: o.couponCode, userId, lock: true } : undefined, slotStart: slot?.startsAt, wallet: { userId, use: !!o.useWallet }, // the user is locked above, so the wallet cannot be spent twice
    });
    const bad = q.items.find((i) => i.problem);
    if (bad) throw conflict("cart_changed", `${bad.product ? (bad.product as Row).name : "An item"}: ${bad.problem}`);
    if (q.subtotal < q.minOrder) throw badRequest("min_order", `Minimum order is ₹${q.minOrder / 100}`);
    if (q.coupon?.problem) throw conflict("coupon", q.coupon.problem);
    if (q.total !== o.expectedTotal) throw conflict("cart_changed", "Prices have changed. Please review your cart.");
    await assertMayOrder(t, userId, o.paymentMethod, q.total, settings);

    const prepaid = o.paymentMethod !== "cod";
    const order = (await t.one(
      `INSERT INTO orders (user_id, idempotency_key, address, subtotal, delivery_fee, total, payment_method, payment_status, payment_due_at, eta_minutes, note, buyer_gstin, buyer_name, buyer_address, discount, coupon_id, coupon_code, slot_id, slot_start, slot_end, wallet)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $9::int IS NULL THEN NULL ELSE now() + make_interval(mins => $9::int) END, $10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
      [userId, o.idempotencyKey, JSON.stringify(address), q.subtotal, q.deliveryFee, q.total, o.paymentMethod,
       prepaid ? "awaiting" : "cod", prepaid ? settings.paymentWindowMinutes : null, q.etaMinutes, o.note, o.buyerGstin, o.buyerName, o.buyerAddress,
       q.discount, q.couponId, q.couponId ? q.coupon!.code : "", slot?.id ?? null, slot?.startsAt ?? null, slot?.endsAt ?? null, q.wallet]))!;
    await walletEntry(t, userId, "spent", -q.wallet, order.id);
    if (o.buyerGstin) await t.run("UPDATE users SET business_gstin=$2, business_name=$3, business_address=$4 WHERE id=$1", [userId, o.buyerGstin, o.buyerName, o.buyerAddress]);

    const rates = new Map((await t.many("SELECT id, commission_bps FROM vendors WHERE id = ANY($1)", [q.items.map((i) => (i.product as Row).vendorId)])).map((v) => [v.id, v.commissionBps ?? settings.commissionBps]));
    // Your own store is not billed for commission, and neither is a shop under your own GSTIN.
    const billed = new Set((await t.many("SELECT id FROM vendors WHERE NOT is_platform_store AND gstin <> $1", [settings.businessGstin])).map((v) => v.id));
    const owners = new Map((await t.many("SELECT id, owner_user_id FROM vendors WHERE id = ANY($1)", [q.items.map((i) => (i.product as Row).vendorId)])).map((v) => [v.id, v.ownerUserId as number]));
    const groups = new Map<number, typeof q.items>();
    for (const i of q.items) {
      const v = (i.product as Row).vendorId;
      groups.set(v, [...(groups.get(v) ?? []), i]);
    }
    const subtotals = [...groups.values()].map((g) => g.reduce((a, i) => a + i.lineTotal, 0));
    const shares = allocate(q.deliveryFee, subtotals), discounts = allocate(q.discount, subtotals), wallets = allocate(q.wallet, subtotals.map((s, i) => s - discounts[i]!));
    const status = prepaid ? "awaiting_payment" : "placed";
    let n = 0;
    for (const [vendorId, lines] of groups) {
      const subtotal = subtotals[n]!, share = shares[n]!, discount = discounts[n]!, wallet = wallets[n]!, bps = rates.get(vendorId)!;
      n++;
      const gstBps = settings.businessGstin && commissionOf(subtotal, bps) && billed.has(vendorId) ? settings.commissionGstBps : null;
      const { commission, commissionGst, vendorEarning } = splitSale(subtotal, bps, gstBps);
      const vo = (await t.one(
        `INSERT INTO vendor_orders (order_id, vendor_id, status, subtotal, delivery_share, total, commission_bps, commission, vendor_earning, commission_gst_bps, commission_gst, discount, wallet)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [order.id, vendorId, status, subtotal, share, subtotal + share - discount - wallet, bps, commission, vendorEarning, gstBps, commissionGst, discount, wallet]))!;
      for (const l of lines) {
        const p = l.product as Row;
        await t.run(
          `INSERT INTO order_items (vendor_order_id, product_id, name, unit, image_url, mrp, price, qty, line_total, cost_price)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,(SELECT cost_price FROM products WHERE id=$2))`,
          [vo.id, p.id, p.name, optionLabel(p), p.imageUrl, p.mrp, p.price, l.qty, l.lineTotal]);
        const { stock } = (await t.one("UPDATE products SET stock = stock - $2 WHERE id=$1 RETURNING stock", [p.id, l.qty]))!;
        if (stock <= LOW_STOCK && (stock === 0 || p.stock > LOW_STOCK)) // once when it gets low, and once when it is gone
          await notify(t, { userId: owners.get(vendorId)!, side: "shop", productId: p.id, tag: `low-${p.id}`, title: stock ? "Running low" : "Sold out", body: `${p.name}, ${optionLabel(p)}: ${stock} left` });
      }
      await addEvent(t, vo.id, status, "customer");
      if (!prepaid) await startWaiting(t, vo.id); // a prepaid order reaches the shop when its payment is there
    }
    return order.id;
  });
}

export const addEvent = (t: Db, voId: number, status: string, actor: Actor, note = "") =>
  t.run("INSERT INTO order_events (vendor_order_id, status, actor, note) VALUES ($1,$2,$3,$4)", [voId, status, actor, note]);

/** Every state change locks the parent order first, so all changes to one order are serialised. */
const lockOrder = async (t: Db, orderId: number): Promise<Row> => {
  const o = await t.one("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [orderId]);
  if (!o) throw notFound("Order");
  return o;
};
const vendorOrdersOf = (t: Db, orderId: number) => t.many("SELECT * FROM vendor_orders WHERE order_id=$1 ORDER BY id", [orderId]);
async function lockByVendorOrder(t: Db, voId: number): Promise<{ order: Row; vo: Row }> {
  const ref = await t.one("SELECT order_id FROM vendor_orders WHERE id=$1", [voId]);
  if (!ref) throw notFound("Order");
  const order = await lockOrder(t, ref.orderId);
  return { order, vo: (await t.one("SELECT * FROM vendor_orders WHERE id=$1", [voId]))! };
}

const NEXT: Record<string, string> = { placed: "accepted", accepted: "packed", packed: "out_for_delivery", out_for_delivery: "delivered" };

const CODE_TRIES = 5;
/** Shops and riders need the customer's code to finish a delivery. You can finish one without it, and that is written in the order's history. */
export async function advance(voId: number, to: string, actor: Actor, vendorId?: number, code?: string | null, riderUserId?: number) {
  const problem = await tx(async (t) => {
    const { order, vo } = await lockByVendorOrder(t, voId);
    if (vendorId !== undefined && vo.vendorId !== vendorId) throw notFound("Order");
    if (riderUserId !== undefined && !(await t.one("SELECT 1 FROM riders WHERE id=$1 AND user_id=$2 AND is_active", [vo.deliveryPartnerId, riderUserId]))) throw notFound("Order");
    if (vo.status === to) return; // repeated tap
    if (NEXT[vo.status] !== to) throw conflict("bad_status", `Order is ${vo.status.replaceAll("_", " ")}; it cannot move to ${to.replaceAll("_", " ")}`);
    const { deliveryCodeEnabled, pickupCheck } = await getSettings(t), needsCode = to === "delivered" && deliveryCodeEnabled && vo.deliveryCode;
    if (needsCode && actor !== "admin") {
      const locked = conflict("code_locked", "Too many wrong codes. Please contact support to finish this order.");
      if (vo.deliveryCodeTries >= CODE_TRIES) return locked;
      if (!code) return badRequest("code_needed", "Ask the customer for the 4-digit delivery code. If you cannot enter it, update the app.");
      if (code !== vo.deliveryCode) { // returned, not thrown: a throw would undo the count
        await t.run("UPDATE vendor_orders SET delivery_code_tries=delivery_code_tries+1 WHERE id=$1", [voId]);
        const left = CODE_TRIES - vo.deliveryCodeTries - 1;
        return left ? badRequest("code_wrong", `Wrong delivery code. ${left} ${left === 1 ? "try" : "tries"} left.`) : locked;
      }
    }
    if (to === "out_for_delivery" && pickupCheck && vo.deliveryPartnerId && actor !== "admin") {
      if (!vo.handedAt) throw conflict("pickup_code_needed", actor === "rider" ? "Give the shop your pickup code first. If you cannot see it, update the app." : "Ask the delivery person for the pickup code. If you cannot enter it, update the app.");
      if (actor === "rider" && !vo.pickupPhoto) throw badRequest("photo_needed", "Add a photo of the goods first. If you cannot, update the app.");
    }
    const newCode = to === "out_for_delivery" && deliveryCodeEnabled ? String(randomInt(1000, 10_000)) : null;
    if (newCode) await t.run("UPDATE vendor_orders SET delivery_code=$2, delivery_code_tries=0 WHERE id=$1", [voId, newCode]);
    await t.run("UPDATE vendor_orders SET status=$2, delivered_at = CASE WHEN $2='delivered' THEN now() END, delivery_problem = CASE WHEN $2='out_for_delivery' THEN NULL ELSE delivery_problem END WHERE id=$1", [voId, to]);
    await addEvent(t, voId, to, actor, needsCode ? (actor !== "admin" ? "Delivery code checked" : "Without the delivery code")
      : to === "out_for_delivery" && pickupCheck && vo.deliveryPartnerId && actor === "admin" && !vo.handedAt ? "Without the pickup code" : "");
    const [title, body] = PROGRESS[to]!;
    await tellCustomer(t, vo, title, newCode ? `Give the code ${newCode} only when you have received it` : body);
    if (to === "out_for_delivery") await issueBills(t, voId); // goods must leave with a bill; if details are missing it is made later
    if (to === "delivered") {
      await bookSale(t, order, vo);
      await rewardReferral(t, order, await t.one("SELECT sum(subtotal) AS n FROM vendor_orders WHERE order_id=$1 AND status<>'cancelled'", [order.id]).then((r) => r!.n), await getSettings(t));
      await forgetPlace(t, vo.deliveryPartnerId);
    }
  });
  if (problem) throw problem;
  if (["accepted", "delivered"].includes(to)) void offerAround(); // a new order to bring, or someone is free again
}

export const FAILED = { not_home: "Nobody was at the address", refused: "The order was refused at the door", address: "The address could not be found", other: "The order could not be delivered" } as const;
export const failedBody = z.object({ problem: z.enum(Object.keys(FAILED) as [keyof typeof FAILED], { error: "Choose what happened" }), note: f.optText(200) }).refine((b) => b.problem !== "other" || b.note, "Write what happened");
/**
 * The order comes back to the shop. It is packed again, so it can be sent out once more or be cancelled, which returns
 * the stock, reverses the bill and refunds a prepaid order. No money has been booked yet, because that only happens on delivery.
 */
export async function deliveryFailed(voId: number, actor: Actor, b: z.infer<typeof failedBody>, vendorId?: number, riderUserId?: number) {
  await tx(async (t) => {
    const { vo } = await lockByVendorOrder(t, voId);
    if (vendorId !== undefined && vo.vendorId !== vendorId) throw notFound("Order");
    if (riderUserId !== undefined && !(await t.one("SELECT 1 FROM riders WHERE id=$1 AND user_id=$2 AND is_active", [vo.deliveryPartnerId, riderUserId]))) throw notFound("Order");
    if (vo.status === "packed" && vo.deliveryProblem === b.problem) return; // repeated tap
    if (vo.status !== "out_for_delivery") throw conflict("bad_status", "Only an order that is out for delivery can come back");
    await t.run(`UPDATE vendor_orders SET status='packed', delivery_problem=$2, failed_deliveries=failed_deliveries+1, delivery_code=NULL, delivery_code_tries=0,
      pickup_code=CASE WHEN delivery_partner_id IS NOT NULL THEN $3 END, pickup_code_tries=0, handed_at=NULL, pickup_photo=NULL, at_shop_at=NULL WHERE id=$1`, [voId, b.problem, String(randomInt(1000, 10_000))]);
    if (vo.pickupPhoto) await t.run("DELETE FROM files WHERE NOT is_public AND name=$1", [vo.pickupPhoto]);
    const reason = b.note ? `${FAILED[b.problem]}: ${b.note}` : FAILED[b.problem];
    await addEvent(t, voId, "delivery_failed", actor, reason);
    await tellCustomer(t, vo, "We could not deliver your order", `${FAILED[b.problem]}. Please call the shop`);
    if (actor !== "vendor") await tellShop(t, vo, "Not delivered", `${reason}. Send it again or cancel it`, true);
    await forgetPlace(t, vo.deliveryPartnerId);
  });
}
/** Where a rider is, is only kept while an order is on the way with them. */
const forgetPlace = (t: Db, riderId: number | null) => t.run(
  `DELETE FROM rider_places p USING riders d WHERE d.id=$1 AND p.user_id=d.user_id
     AND NOT EXISTS (SELECT 1 FROM vendor_orders vo JOIN riders x ON x.id=vo.delivery_partner_id WHERE x.user_id=d.user_id AND vo.status='out_for_delivery')`, [riderId]);

/** Money is booked only on delivery, never at checkout. */
async function bookSale(t: Db, order: Row, vo: Row) {
  const vendorEntry = (type: string, amount: number) =>
    t.run("INSERT INTO vendor_ledger (vendor_id, vendor_order_id, type, amount) VALUES ($1,$2,$3,$4)", [vo.vendorId, vo.id, type, amount]);
  await vendorEntry("sale", vo.subtotal);
  if (vo.commission) await vendorEntry("commission", -vo.commission);
  if (vo.commissionGst) await vendorEntry("commission_gst", -vo.commissionGst); // tax you pass on to the government, so it is not in platform_ledger
  const rider = vo.deliveryPartnerId && (await t.one("SELECT id, vendor_id, pay_per_delivery FROM riders WHERE id=$1", [vo.deliveryPartnerId]));
  if (rider?.payPerDelivery) await t.run("INSERT INTO rider_pay (rider_id, vendor_order_id, amount) VALUES ($1,$2,$3)", [rider.id, vo.id, rider.payPerDelivery]);
  if (order.paymentMethod === "cod" && vo.total) {
    // Cash that Sukoon Mart's own rider collects never reaches the shop.
    if ((await getSettings(t)).codCollector === "vendor" && !(rider && rider.vendorId == null)) await vendorEntry("cod_cash_held", -vo.total);
    if (rider) await t.run("INSERT INTO rider_cash (rider_id, vendor_order_id, amount) VALUES ($1,$2,$3)", [rider.id, vo.id, vo.total]);
  }
  await bookTcs(t, vo.id);
  await platformEntry(t, vo.id, "commission", vo.commission);
  await platformEntry(t, vo.id, "delivery_fee", vo.deliveryShare);
  await platformEntry(t, vo.id, "coupon", -vo.discount);
  await platformEntry(t, vo.id, "wallet", -vo.wallet);
}
const platformEntry = async (t: Db, voId: number, type: string, amount: number, refundId: number | null = null) => {
  if (amount) await t.run("INSERT INTO platform_ledger (vendor_order_id, type, amount, refund_id) VALUES ($1,$2,$3,$4)", [voId, type, amount, refundId]);
};

const createRefund = (t: Db, vo: Row, reason: string) =>
  t.run("INSERT INTO refunds (vendor_order_id, amount, reason) VALUES ($1,$2,$3)", [vo.id, vo.total, reason]);

async function cancelOne(t: Db, order: Row, vo: Row, actor: Actor, reason: string) {
  await t.run("UPDATE vendor_orders SET status='cancelled', cancel_reason=$2 WHERE id=$1", [vo.id, reason]);
  await t.many("SELECT id FROM products WHERE id IN (SELECT product_id FROM order_items WHERE vendor_order_id=$1) ORDER BY id FOR UPDATE", [vo.id]);
  await t.run(
    `UPDATE products p SET stock = p.stock + i.qty FROM order_items i
     WHERE i.vendor_order_id=$1 AND p.id = i.product_id`, [vo.id]);
  await addEvent(t, vo.id, "cancelled", actor, reason);
  await creditBills(t, vo.id, reason);
  await walletEntry(t, order.userId, "returned", vo.wallet, order.id);
  await forgetPlace(t, vo.deliveryPartnerId);
  if (order.paymentStatus === "verified") await createRefund(t, vo, reason);
  if (actor !== "customer" || (order.paymentStatus === "verified" && order.paymentMethod !== "online")) await tellCustomer(t, vo, "Order cancelled", `${reason}${order.paymentStatus === "verified" ? `. ${await refundNews(t, order, vo.total)}` : ""}`);
  if (actor !== "vendor" && vo.status !== "awaiting_payment") await tellShop(t, vo, "Order cancelled", reason); // it never saw an unpaid one
  if (order.paymentStatus === "submitted") await createRefund(t, vo, `${reason} (payment not verified yet: check before refunding)`);
}

export const removeBody = z.object({ items: f.itemQtys.min(1, "Choose what to remove"), subtotal: f.paise, outOfStock: z.boolean(), reason: f.text("Reason", 200) });

/**
 * Takes items out of an order that has not left the shop yet, usually because they ran out. The delivery fee stays as agreed.
 * COD customers pay less; UPI customers get the difference back. `subtotal` is what the caller saw, so a repeated tap cannot remove twice.
 */
export async function removeItems(voId: number, actor: "vendor" | "admin", b: z.infer<typeof removeBody>, vendorId?: number) {
  await tx(async (t) => {
    const { order, vo } = await lockByVendorOrder(t, voId);
    if (vendorId !== undefined && vo.vendorId !== vendorId) throw notFound("Order");
    if (!["placed", "accepted", "packed"].includes(vo.status)) throw conflict("bad_status", "Items can only be removed before the order is sent out");
    if (vo.failedDeliveries) throw conflict("has_bill", "This order was already sent out once and has a bill. Deliver all of it, or cancel it.");
    if (vo.subtotal !== b.subtotal) throw conflict("changed", "This order has changed. Please check it again.");
    const items = await t.many("SELECT * FROM order_items WHERE vendor_order_id=$1 ORDER BY id", [voId]);
    const out = b.items.map(({ id, qty }) => {
      const item = items.find((i) => i.id === id);
      if (!item) throw notFound("Item");
      if (qty > item.qty) throw badRequest("too_many", `The order has only ${item.qty} of ${item.name}`);
      return { item, qty };
    });
    const amount = out.reduce((a, o) => a + o.item.price * o.qty, 0), subtotal = vo.subtotal - amount;
    if (out.reduce((a, o) => a + o.qty, 0) === items.reduce((a, i) => a + i.qty, 0)) throw conflict("nothing_left", "Nothing would be left. Cancel the order instead.");
    await t.many("SELECT id FROM products WHERE id = ANY($1) ORDER BY id FOR UPDATE", [out.map((o) => o.item.productId)]);
    for (const { item, qty } of out) {
      if (qty === item.qty) await t.run("DELETE FROM order_items WHERE id=$1", [item.id]);
      else await t.run("UPDATE order_items SET qty = qty - $2, line_total = price * (qty - $2) WHERE id=$1", [item.id, qty]);
      await t.run("INSERT INTO order_removals (vendor_order_id, product_id, name, qty, amount, reason) VALUES ($1,$2,$3,$4,$5,$6)", [voId, item.productId, item.name, qty, item.price * qty, b.reason]);
      // Ran out: nobody else should be able to order it. Otherwise the pieces go back on the shelf.
      await t.run("UPDATE products SET stock = CASE WHEN $2 THEN 0 ELSE stock + $3 END WHERE id=$1", [item.productId, b.outOfStock, qty]);
    }
    const s = splitSale(subtotal, vo.commissionBps, vo.commissionGstBps);
    // The coupon shrinks with the order, so the customer gets back what they paid for these items.
    const discount = Math.floor((vo.discount * subtotal) / vo.subtotal), wallet = Math.floor((vo.wallet * subtotal) / vo.subtotal), back = amount - (vo.discount - discount) - (vo.wallet - wallet);
    await t.run("UPDATE vendor_orders SET subtotal=$2, discount=$6, wallet=$7, total=$2+delivery_share-$6-$7, commission=$3, commission_gst=$4, vendor_earning=$5 WHERE id=$1", [voId, subtotal, s.commission, s.commissionGst, s.vendorEarning, discount, wallet]);
    await walletEntry(t, order.userId, "returned", vo.wallet - wallet, order.id);
    const detail = out.map((o) => `${o.qty} × ${o.item.name}`).join(", ");
    await addEvent(t, voId, "items_removed", actor, `${detail}: ${b.reason}`);
    await tellCustomer(t, vo, "Some items are not available", `${detail} removed. ${order.paymentStatus === "verified" ? await refundNews(t, order, back) : `You now pay ${rs(subtotal + vo.deliveryShare - discount - wallet)}`}`);
    if (actor === "admin") await tellShop(t, vo, "Order changed", `${detail} removed`);
    if (order.paymentStatus === "verified" && back > 0) await t.run("INSERT INTO refunds (vendor_order_id, amount, reason, detail) VALUES ($1,$2,$3,$4)", [voId, back, b.reason, detail]);
  });
}

/** Before payment is settled an order can only be cancelled as a whole, so the UPI amount never changes. */
export async function cancelVendorOrder(voId: number, actor: "vendor" | "admin", reason: string, vendorId?: number) {
  await tx(async (t) => {
    const { order, vo } = await lockByVendorOrder(t, voId);
    if (vendorId !== undefined && vo.vendorId !== vendorId) throw notFound("Order");
    if (vo.status === "awaiting_payment") {
      if (actor !== "admin") throw conflict("bad_status", "This order is waiting for payment");
      for (const each of await vendorOrdersOf(t, order.id)) await cancelOne(t, order, each, actor, reason);
      return;
    }
    if (!NEXT[vo.status]) throw conflict("bad_status", `Order is already ${vo.status}`);
    await cancelOne(t, order, vo, actor, reason);
  });
}

export async function cancelByCustomer(orderId: number, userId: number, reason: string) {
  await tx(async (t) => {
    const order = await lockOrder(t, orderId);
    if (order.userId !== userId) throw notFound("Order");
    if (order.paymentStatus === "submitted")
      throw conflict("payment_review", "Your payment is being verified. Please contact support to cancel.");
    const vos = await vendorOrdersOf(t, orderId);
    const open = vos.filter((v) => v.status !== "cancelled");
    if (!open.length || open.some((v) => v.status !== "placed" && v.status !== "awaiting_payment"))
      throw conflict("bad_status", "The store has already started on this order, so it cannot be cancelled here.");
    for (const vo of open) await cancelOne(t, order, vo, "customer", reason);
  });
}

export async function submitPayment(orderId: number, userId: number, utr: string, screenshot: string | null) {
  const mail = await tx(async (t) => {
    const order = await lockOrder(t, orderId);
    if (order.userId !== userId) throw notFound("Order");
    if (order.paymentMethod !== "upi" || !["awaiting", "rejected"].includes(order.paymentStatus))
      throw conflict("payment_state", "Payment details were already submitted for this order");
    if (!(await vendorOrdersOf(t, orderId)).some((v) => v.status === "awaiting_payment"))
      throw conflict("order_cancelled", "This order was cancelled. If you have already paid, please contact support.");
    if (await t.one("SELECT 1 FROM payments WHERE utr=$1 AND status<>'rejected'", [utr]))
      throw conflict("utr_used", "This UTR was already used for another payment");
    await t.run("INSERT INTO payments (order_id, amount, utr, screenshot) VALUES ($1,$2,$3,$4)", [orderId, order.total, utr, screenshot]);
    await t.run("UPDATE orders SET payment_status='submitted' WHERE id=$1", [orderId]);
    const news = `${codeOf(orderId)} · ${rs(order.total)}. The shop gets the order after you confirm it`;
    await tellAdmin(t, { orderId, tag: `payment-${orderId}`, title: "Payment to check", body: news, ring: true });
    return news;
  });
  mailAdmin("Payment to check", mail);
}

/** The money is there: the shops get the order. */
async function paymentIn(t: Db, orderId: number, actor: Actor) {
  await t.run("UPDATE orders SET payment_status='verified' WHERE id=$1", [orderId]);
  for (const vo of await vendorOrdersOf(t, orderId)) {
    if (vo.status !== "awaiting_payment") continue;
    await t.run("UPDATE vendor_orders SET status='placed' WHERE id=$1", [vo.id]);
    await addEvent(t, vo.id, "placed", actor, "Payment verified");
    await startWaiting(t, vo.id);
    await tellCustomer(t, vo, "Payment confirmed", "Your order is with the shop");
  }
}
/** Razorpay has confirmed that a payment page was paid. Called again for the same page, it does nothing. */
export async function onlinePaid(orderId: number, linkId: number, paymentId: string, amount: number) {
  await tx(async (t) => {
    const order = await lockOrder(t, orderId);
    if (!(await t.run("UPDATE payment_links SET status='paid' WHERE id=$1 AND status<>'paid'", [linkId]))) return;
    await t.run("INSERT INTO payments (order_id, amount, utr, status, note, reviewed_at) VALUES ($1,$2,$3,'verified','Paid online',now())", [orderId, amount, paymentId]);
    const late = (await vendorOrdersOf(t, orderId)).filter((v) => v.status === "cancelled");
    await paymentIn(t, orderId, "system");
    for (const vo of late) { // paid at the last moment, after the order was cancelled
      await createRefund(t, vo, "Paid after the order was cancelled");
      await tellCustomer(t, vo, "Payment received too late", `The order was already cancelled. ${await refundNews(t, order, vo.total)}`);
    }
  });
}

export async function reviewPayment(paymentId: number, adminId: number, approve: boolean, note: string) {
  await tx(async (t) => {
    const ref = await t.one("SELECT order_id FROM payments WHERE id=$1", [paymentId]);
    if (!ref) throw notFound("Payment");
    await lockOrder(t, ref.orderId);
    const changed = await t.run(
      "UPDATE payments SET status=$2, note=$3, reviewed_by=$4, reviewed_at=now() WHERE id=$1 AND status='submitted'",
      [paymentId, approve ? "verified" : "rejected", note, adminId]);
    if (!changed) throw conflict("already_reviewed", "This payment was already reviewed");
    if (approve) await paymentIn(t, ref.orderId, "admin");
    else {
      const first = (await vendorOrdersOf(t, ref.orderId)).find((v) => v.status === "awaiting_payment");
      if (first) await tellCustomer(t, first, "Payment not accepted", `${note}. Please check and send the details again`);
      // Give the customer a fresh window to resubmit; no money arrived, so nothing to refund.
      await t.run(
        `UPDATE orders SET payment_status='rejected',
           payment_due_at = now() + make_interval(mins => (SELECT payment_window_minutes FROM settings)) WHERE id=$1`, [ref.orderId]);
      await t.run(
        `UPDATE refunds SET status='dismissed', reference='Payment rejected', processed_at=now()
         WHERE status='pending' AND vendor_order_id IN (SELECT id FROM vendor_orders WHERE order_id=$1)`, [ref.orderId]);
    }
  });
}

/**
 * Admin refunds a delivered order: all that is left of it, or only some items and/or the delivery fee.
 * Reverses that part of the sale, commission, GST, TCS and coupon. Stock is not returned to the shelf. `also` runs in the same transaction.
 */
export async function refundDelivered(voId: number, reason: string, part?: { items: { id: number; qty: number }[]; delivery: boolean }, also?: (t: Db) => Promise<void>) {
  await tx(async (t) => {
    let { order, vo } = await lockByVendorOrder(t, voId);
    if (vo.status !== "delivered") throw conflict("bad_status", "Only delivered orders can be refunded here");
    const items = await t.many("SELECT * FROM order_items WHERE vendor_order_id=$1 ORDER BY id", [voId]);
    if (part?.items.some((p) => !items.some((i) => i.id === p.id))) throw notFound("Item");
    const back = items.map((i) => {
      const left = i.qty - i.refundedQty, qty = part ? part.items.find((p) => p.id === i.id)?.qty ?? 0 : left;
      if (qty > left) throw badRequest("too_many", left ? `Only ${left} of ${i.name} can still be refunded` : `${i.name} was already refunded`);
      return { item: i, before: i.refundedQty as number, qty };
    });
    if (part?.delivery && vo.refundedDelivery) throw badRequest("too_many", "The delivery fee was already refunded");
    const sale = back.reduce((a, b) => a + b.item.price * b.qty, 0), fee = part && !part.delivery ? 0 : vo.deliveryShare - vo.refundedDelivery;
    if (!(sale + fee)) throw badRequest("nothing", "Choose what to refund");
    // A bill made after this would show the full amount with nothing to reverse it, so it has to exist first.
    const problem = await issueBills(t, voId);
    if (problem && problem !== TOO_OLD) throw conflict("bill_incomplete", `The bill must be complete before a refund. ${problem}`);

    const share = (whole: number) => slice(whole, vo.refundedSubtotal, vo.refundedSubtotal + sale, vo.subtotal);
    const coupon = share(vo.discount), wallet = share(vo.wallet), paid = sale + fee - coupon - wallet; // what a coupon paid does not go back to the customer; what the wallet paid goes back into it
    if (paid <= 0) throw badRequest("nothing", "Choose what to refund");
    const commission = share(vo.commission), gst = 2 * share(vo.commissionGst / 2);
    const detail = [...back.filter((b) => b.qty).map((b) => `${b.qty} × ${b.item.name}`), fee && "Delivery fee"].filter(Boolean).join(", ");
    const { id: refundId } = (await t.one("INSERT INTO refunds (vendor_order_id, amount, reason, detail) VALUES ($1,$2,$3,$4) RETURNING id", [voId, paid, reason, detail]))!;
    for (const b of back) if (b.qty) await t.run("UPDATE order_items SET refunded_qty = refunded_qty + $2 WHERE id=$1", [b.item.id, b.qty]);
    vo = (await t.one(
      `UPDATE vendor_orders SET refunded_subtotal=refunded_subtotal+$2, refunded_delivery=refunded_delivery+$3, refunded_commission=refunded_commission+$4,
         refunded_commission_gst=refunded_commission_gst+$5 WHERE id=$1 RETURNING *`, [voId, sale, fee, commission, gst]))!;
    if (vo.refundedSubtotal === vo.subtotal && vo.refundedDelivery === vo.deliveryShare) {
      await t.run("UPDATE vendor_orders SET status='refunded', cancel_reason=$2 WHERE id=$1", [voId, reason]);
      await addEvent(t, voId, "refunded", "admin", reason);
    }
    await tellCustomer(t, vo, "Refund started", await refundNews(t, order, paid));
    await walletEntry(t, order.userId, "returned", wallet, order.id);
    await creditBills(t, voId, reason, { refundId, items: back, delivery: fee > 0 });
    await returnTcs(t, voId, refundId);
    const entry = async (type: string, amount: number) => {
      if (amount) await t.run("INSERT INTO vendor_ledger (vendor_id, vendor_order_id, type, amount, refund_id) VALUES ($1,$2,$3,$4,$5)", [vo.vendorId, voId, type, amount, refundId]);
    };
    await entry("sale_reversal", -sale);
    await entry("commission_reversal", commission);
    await entry("commission_gst_reversal", gst);
    await platformEntry(t, voId, "commission_reversal", -commission, refundId);
    await platformEntry(t, voId, "delivery_fee_reversal", -fee, refundId);
    await platformEntry(t, voId, "coupon_reversal", coupon, refundId);
    await platformEntry(t, voId, "wallet_reversal", wallet, refundId);
    if (also) await also(t);
  });
}

/** Releases stock held by UPI orders that were never paid. */
export async function expireUnpaid(): Promise<number> {
  const due = await db.many("SELECT id FROM orders WHERE payment_status IN ('awaiting','rejected') AND payment_due_at < now() LIMIT 100");
  let n = 0;
  for (const { id } of due) {
    await tx(async (t) => {
      const order = await lockOrder(t, id);
      if (!["awaiting", "rejected"].includes(order.paymentStatus) || order.paymentDueAt > new Date()) return;
      for (const vo of await vendorOrdersOf(t, id))
        if (vo.status === "awaiting_payment") { await cancelOne(t, order, vo, "system", "Payment not received in time"); n++; }
      await t.run("UPDATE orders SET payment_due_at = NULL WHERE id=$1", [id]);
    });
  }
  return n;
}

/** The admin has sent the money back, or closed the request. */
export async function resolveRefund(id: number, status: "processed" | "dismissed", reference: string) {
  await tx(async (t) => {
    const r = await t.one("UPDATE refunds SET status=$2, reference=$3, processed_at=now() WHERE id=$1 AND status='pending' RETURNING vendor_order_id, amount", [id, status, reference]);
    if (!r) throw notFound("Pending refund");
    if (status === "processed") await tellCustomer(t, (await t.one("SELECT * FROM vendor_orders WHERE id=$1", [r.vendorOrderId]))!, "Refund sent", `${rs(r.amount)}, reference ${reference}`);
  });
}

const GRACE_MINUTES = 2, STOP_REMINDING_HOURS = 2;
/**
 * Orders the shop has not accepted: rings the shop again and again, tells you once, and in the end cancels.
 * Nothing is cancelled without a reminder first, even if the server was asleep in between.
 */
export async function chaseShops(): Promise<{ reminded: number; cancelled: number }> {
  let reminded = 0, cancelled = 0;
  const due = await db.many(`SELECT id FROM vendor_orders WHERE status='placed' AND (ring_at <= now() OR remind_at <= now() OR (accept_by <= now() AND late_at <= now() - interval '${GRACE_MINUTES} minutes')) ORDER BY id LIMIT 100`);
  for (const { id } of due) {
    // One order that fails must not hold up the others.
    await tx(async (t) => {
      const { order } = await lockByVendorOrder(t, id);
      const vo = await t.one(
        `SELECT *, accept_by <= now() AND late_at <= now() - interval '${GRACE_MINUTES} minutes' AS over, remind_at <= now() AS due, ring_at <= now() AS opened FROM vendor_orders WHERE id=$1 AND status='placed'`, [id]);
      if (vo?.over) { await cancelOne(t, order, vo, "system", "The shop did not accept the order in time"); cancelled++; return; }
      if (vo?.opened) return startWaiting(t, id); // the shop has opened
      if (!vo?.due) return; // accepted meanwhile
      await t.run(
        `UPDATE vendor_orders vo SET late_at=coalesce(late_at, now()),
           remind_at = CASE WHEN late_at IS NULL OR late_at > now() - interval '${STOP_REMINDING_HOURS} hours' THEN now() + make_interval(mins => s.accept_remind_minutes) END FROM settings s WHERE vo.id=$1`, [id]);
      await tellShop(t, vo, "Order still waiting", vo.acceptBy && vo.acceptBy > new Date() ? `Accept it before ${clock(vo.acceptBy)} or it is cancelled` : "Please accept or reject it now", true);
      reminded++;
      if (!vo.lateAt) await tellOwner(t, vo);
    }).catch((e) => console.error(`chaseShops: order ${id}`, e));
  }
  return { reminded, cancelled };
}
const clock = (d: Date) => d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
/** You are the owner of the platform's own store. When that store itself is late, the reminder already went to you. */
async function tellOwner(t: Db, vo: Row) {
  const o = await t.one("SELECT own.owner_user_id, v.store_name, u.phone FROM vendors own, vendors v JOIN users u ON u.id=v.owner_user_id WHERE own.is_platform_store AND v.id=$1 AND NOT v.is_platform_store", [vo.vendorId]);
  if (o) await notify(t, { userId: o.ownerUserId, side: "shop", orderId: vo.orderId, tag: `late-${vo.id}`, title: "A shop is not answering", body: `${o.storeName} has not accepted ${codeOf(vo.orderId)}. Call ${o.phone}` });
}

/** The returns of one shop's part `vo`, with their items. */
export const RETURNS = `(SELECT json_agg(x ORDER BY x.id) FROM (SELECT r.id, r.kind, r.detail, r.status, r.reply, r.created_at, r.photo IS NOT NULL AS has_photo,
  (SELECT string_agg(ri.qty || ' × ' || i.name, ', ' ORDER BY i.id) FROM return_items ri JOIN order_items i ON i.id=ri.order_item_id WHERE ri.return_id=r.id) AS items FROM returns r WHERE r.vendor_order_id=vo.id) x)`;

/** Full order view. `where` is trusted SQL written in this codebase, never user input. */
export async function loadOrders(where: string, params: unknown[], opts: { limit?: number; offset?: number; audience: "customer" | "admin" }) {
  const rows = await db.many(
    `SELECT o.*, 'SM' || (100000 + o.id) AS code, u.phone AS customer_phone, u.name AS customer_name, u.refund_upi, (SELECT delivery_code_enabled FROM settings) AS code_enabled, (SELECT return_days FROM settings) AS return_days,
       (SELECT json_agg(x ORDER BY x.id) FROM (
          SELECT vo.*, v.store_name, v.lat AS store_lat, v.lng AS store_lng, ow.phone AS store_phone,
            (SELECT json_build_object('id', d.id, 'name', d.name, 'phone', du.phone, 'own', d.vendor_id IS NOT NULL, 'place', (SELECT json_build_object('lat', w.lat, 'lng', w.lng, 'seenAt', w.seen_at) FROM rider_places w WHERE w.user_id=d.user_id AND vo.status='out_for_delivery' AND w.seen_at > now() - interval '15 minutes'))
               FROM riders d JOIN users du ON du.id=d.user_id WHERE d.id=vo.delivery_partner_id) AS rider,
            ${RETURNS} AS returns,
            (SELECT json_agg(i ORDER BY i.id) FROM (SELECT oi.*, c.is_returnable FROM order_items oi JOIN products p ON p.id=oi.product_id JOIN categories c ON c.id=p.category_id WHERE oi.vendor_order_id = vo.id) i) AS items,
            (SELECT json_agg(m ORDER BY m.id) FROM order_removals m WHERE m.vendor_order_id = vo.id) AS removals,
            (SELECT json_agg(e ORDER BY e.id) FROM order_events e WHERE e.vendor_order_id = vo.id) AS events,
            (SELECT json_agg(r ORDER BY r.id) FROM refunds r WHERE r.vendor_order_id = vo.id) AS refunds,
            (SELECT json_build_object('amount', sum(r.amount), 'status', CASE WHEN bool_or(r.status='pending') THEN 'pending' WHEN bool_or(r.status='processed') THEN 'processed' ELSE 'dismissed' END,
               'reference', max(r.reference)) FROM refunds r WHERE r.vendor_order_id = vo.id HAVING count(*) > 0) AS refund, -- one summary, for older apps
            (SELECT json_agg(c ORDER BY c.id) FROM (SELECT id, kind, detail, status, reply, created_at, photo IS NOT NULL AS has_photo FROM complaints WHERE vendor_order_id = vo.id) c) AS complaints,
            (SELECT coalesce(json_agg(n.number ORDER BY n.id), '[]') FROM invoices n WHERE n.vendor_order_id = vo.id) AS bills
          FROM vendor_orders vo JOIN vendors v ON v.id = vo.vendor_id JOIN users ow ON ow.id = v.owner_user_id
          WHERE vo.order_id = o.id) x) AS vendor_orders,
       (SELECT row_to_json(p) FROM (SELECT id, utr, amount, status, note, created_at, screenshot IS NOT NULL AS has_screenshot
          FROM payments WHERE order_id = o.id ORDER BY id DESC LIMIT 1) p) AS payment
     FROM orders o JOIN users u ON u.id = o.user_id WHERE ${where} ORDER BY o.id DESC LIMIT ${opts.limit ?? 30} OFFSET ${opts.offset ?? 0}`, params);
  return rows.map((o) => {
    const { idempotencyKey: _k, codeEnabled: _c, returnDays: _r, ...order } = o;
    const vos: Row[] = o.vendorOrders.map((vo: Row) => {
      for (const i of vo.items ?? []) delete i.costPrice; // what the shop paid is nobody else's business
      if (opts.audience === "admin") return vo;
      const seen = Object.fromEntries(Object.entries(vo).filter(([k]) => !/commission|earning|^net|CodeTries|^pickup|^handed|^atShop/i.test(k))); // between you and the shop
      seen.events = (vo.events ?? []).filter((e: Row) => !/^(rider_|arrival_)/.test(e.status)); // how the shop got its delivery person
      if (vo.status !== "out_for_delivery") delete seen.rider; // the number is only for this delivery
      return { ...seen, riderChosen: !!vo.rider && ["accepted", "packed", "out_for_delivery"].includes(vo.status), returnUntil: canReturnUntil(vo, o.returnDays), deliveryCode: vo.status === "out_for_delivery" && o.codeEnabled ? vo.deliveryCode : null };
    });
    const askUpi = o.paymentMethod !== "online" && !o.refundUpi && o.vendorOrders.some((vo: Row) => vo.refunds?.some((r: Row) => r.status === "pending"));
    return { ...order, needsRefundUpi: askUpi, vendorOrders: vos, status: overallStatus(vos), payable: vos.filter((v) => v.status !== "cancelled").reduce((a, v) => a + v.total, 0) };
  });
}

/** Until when something of this part can be returned, or null. */
function canReturnUntil(vo: Row, days: number): string | null {
  if (!days || vo.status !== "delivered" || !vo.items?.some((i: Row) => i.isReturnable && i.qty > i.refundedQty)) return null;
  const until = new Date(new Date(vo.deliveredAt).getTime() + days * 86_400_000);
  return until > new Date() ? until.toISOString() : null;
}

/** One headline status for a multi-shop order: the least advanced part that is still active. */
export function overallStatus(vos: Row[]): string {
  const rank = ["awaiting_payment", "placed", "accepted", "packed", "out_for_delivery", "delivered", "refunded"];
  const active = vos.filter((v) => v.status !== "cancelled").map((v) => rank.indexOf(v.status));
  return active.length ? rank[Math.min(...active)]! : "cancelled";
}

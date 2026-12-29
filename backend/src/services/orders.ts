import { db, tx, type Db, type Row } from "../db.js";
import { badRequest, conflict, notFound } from "../lib/http.js";
import { allocate, commissionOf } from "../lib/money.js";
import { findArea, productsByIds } from "./catalog.js";
import { creditBills, issueBills } from "./invoices.js";

export type Actor = "customer" | "vendor" | "admin" | "system";
export type CartLine = { productId: number; qty: number };

export const getSettings = async (t: Db = db): Promise<Row> => (await t.one("SELECT * FROM settings WHERE id=1"))!;

/** Prices a cart from the database. The app only ever sends product ids and quantities. */
export async function quote(pincode: string, lines: CartLine[], t: Db = db) {
  const area = await findArea(pincode, t);
  if (!area) throw badRequest("not_serviceable", "We do not deliver to this pincode yet");
  const found = new Map((await productsByIds(lines.map((l) => l.productId), pincode, t)).map((p) => [p.id, p]));
  const items = lines.map(({ productId, qty }) => {
    const p = found.get(productId);
    const problem = !p ? "No longer available here"
      : !p.vendorOpen ? "Store is closed"
      : p.stock === 0 ? "Out of stock"
      : p.stock < qty ? `Only ${p.stock} left` : null;
    const { commissionBps: _hidden, ...product } = p ?? {};
    return { productId, qty, product: p ? product : null, lineTotal: p ? p.price * qty : 0, problem };
  });
  const ok = items.filter((i) => !i.problem);
  const subtotal = ok.reduce((a, i) => a + i.lineTotal, 0);
  const savings = ok.reduce((a, i) => a + (i.product as Row).mrp * i.qty - i.lineTotal, 0);
  const deliveryFee = subtotal === 0 || (area.freeAbove != null && subtotal >= area.freeAbove) ? 0 : area.deliveryFee;
  const settings = await getSettings(t);
  return {
    items, subtotal, savings, deliveryFee, total: subtotal + deliveryFee,
    minOrder: area.minOrder, freeAbove: area.freeAbove, etaMinutes: area.etaMinutes,
    codEnabled: settings.codEnabled, upiEnabled: settings.upiEnabled,
    canCheckout: items.length > 0 && ok.length === items.length && subtotal >= area.minOrder,
  };
}

export async function placeOrder(userId: number, o: {
  addressId: number; items: CartLine[]; paymentMethod: "cod" | "upi"; expectedTotal: number; idempotencyKey: string; note: string;
}): Promise<number> {
  return tx(async (t) => {
    // A double tap or a network retry returns the first order instead of creating a second one.
    await t.run("SELECT pg_advisory_xact_lock($1, hashtext($2))", [userId, o.idempotencyKey]);
    const existing = await t.one("SELECT id FROM orders WHERE user_id=$1 AND idempotency_key=$2", [userId, o.idempotencyKey]);
    if (existing) return existing.id;

    const address = await t.one(
      "SELECT label, recipient, phone, line1, landmark, city, pincode, lat, lng FROM addresses WHERE id=$1 AND user_id=$2", [o.addressId, userId]);
    if (!address) throw notFound("Address");
    const settings = await getSettings(t);
    if (!(o.paymentMethod === "cod" ? settings.codEnabled : settings.upiEnabled && settings.upiId))
      throw badRequest("payment_method", "This payment method is not available right now");

    // Lock products in id order (no deadlocks), so price and stock cannot move under us.
    const ids = o.items.map((i) => i.productId).sort((a, b) => a - b);
    await t.many("SELECT id FROM products WHERE id = ANY($1) ORDER BY id FOR UPDATE", [ids]);
    const q = await quote(address.pincode, o.items, t);
    const bad = q.items.find((i) => i.problem);
    if (bad) throw conflict("cart_changed", `${bad.product ? (bad.product as Row).name : "An item"}: ${bad.problem}`);
    if (q.subtotal < q.minOrder) throw badRequest("min_order", `Minimum order is ₹${q.minOrder / 100}`);
    if (q.total !== o.expectedTotal) throw conflict("cart_changed", "Prices have changed. Please review your cart.");

    const upi = o.paymentMethod === "upi";
    const order = (await t.one(
      `INSERT INTO orders (user_id, idempotency_key, address, subtotal, delivery_fee, total, payment_method, payment_status, payment_due_at, eta_minutes, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $9::int IS NULL THEN NULL ELSE now() + make_interval(mins => $9::int) END, $10,$11) RETURNING id`,
      [userId, o.idempotencyKey, JSON.stringify(address), q.subtotal, q.deliveryFee, q.total, o.paymentMethod,
       upi ? "awaiting" : "cod", upi ? settings.paymentWindowMinutes : null, q.etaMinutes, o.note]))!;

    const rates = new Map((await productsByIds(ids, address.pincode, t)).map((p) => [p.vendorId, p.commissionBps ?? settings.commissionBps]));
    const groups = new Map<number, typeof q.items>();
    for (const i of q.items) {
      const v = (i.product as Row).vendorId;
      groups.set(v, [...(groups.get(v) ?? []), i]);
    }
    const subtotals = [...groups.values()].map((g) => g.reduce((a, i) => a + i.lineTotal, 0));
    const shares = allocate(q.deliveryFee, subtotals);
    const status = upi ? "awaiting_payment" : "placed";
    let n = 0;
    for (const [vendorId, lines] of groups) {
      const subtotal = subtotals[n]!, share = shares[n]!, bps = rates.get(vendorId)!;
      n++;
      const commission = commissionOf(subtotal, bps);
      const vo = (await t.one(
        `INSERT INTO vendor_orders (order_id, vendor_id, status, subtotal, delivery_share, total, commission_bps, commission, vendor_earning)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [order.id, vendorId, status, subtotal, share, subtotal + share, bps, commission, subtotal - commission]))!;
      for (const l of lines) {
        const p = l.product as Row;
        await t.run(
          `INSERT INTO order_items (vendor_order_id, product_id, name, unit, image_url, mrp, price, qty, line_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [vo.id, p.id, p.name, p.unit, p.imageUrl, p.mrp, p.price, l.qty, l.lineTotal]);
        await t.run("UPDATE products SET stock = stock - $2 WHERE id=$1", [p.id, l.qty]);
      }
      await addEvent(t, vo.id, status, "customer");
    }
    return order.id;
  });
}

const addEvent = (t: Db, voId: number, status: string, actor: Actor, note = "") =>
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

export async function advance(voId: number, to: string, actor: Actor, vendorId?: number) {
  await tx(async (t) => {
    const { order, vo } = await lockByVendorOrder(t, voId);
    if (vendorId !== undefined && vo.vendorId !== vendorId) throw notFound("Order");
    if (vo.status === to) return; // repeated tap
    if (NEXT[vo.status] !== to) throw conflict("bad_status", `Order is ${vo.status.replaceAll("_", " ")}; it cannot move to ${to.replaceAll("_", " ")}`);
    await t.run("UPDATE vendor_orders SET status=$2, delivered_at = CASE WHEN $2='delivered' THEN now() END WHERE id=$1", [voId, to]);
    await addEvent(t, voId, to, actor);
    if (to === "out_for_delivery") await issueBills(t, voId); // goods must leave with a bill; if details are missing it is made later
    if (to === "delivered") await bookSale(t, order, vo);
  });
}

/** Money is booked only on delivery, never at checkout. */
async function bookSale(t: Db, order: Row, vo: Row) {
  const vendorEntry = (type: string, amount: number) =>
    t.run("INSERT INTO vendor_ledger (vendor_id, vendor_order_id, type, amount) VALUES ($1,$2,$3,$4)", [vo.vendorId, vo.id, type, amount]);
  await vendorEntry("sale", vo.subtotal);
  if (vo.commission) await vendorEntry("commission", -vo.commission);
  if (order.paymentMethod === "cod" && (await getSettings(t)).codCollector === "vendor") await vendorEntry("cod_cash_held", -vo.total);
  await platformEntry(t, vo.id, "commission", vo.commission);
  await platformEntry(t, vo.id, "delivery_fee", vo.deliveryShare);
}
const platformEntry = async (t: Db, voId: number, type: string, amount: number) => {
  if (amount) await t.run("INSERT INTO platform_ledger (vendor_order_id, type, amount) VALUES ($1,$2,$3)", [voId, type, amount]);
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
  if (order.paymentStatus === "verified") await createRefund(t, vo, reason);
  if (order.paymentStatus === "submitted") await createRefund(t, vo, `${reason} (payment not verified yet: check before refunding)`);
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
  await tx(async (t) => {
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
    if (approve) {
      await t.run("UPDATE orders SET payment_status='verified' WHERE id=$1", [ref.orderId]);
      for (const vo of await vendorOrdersOf(t, ref.orderId)) {
        if (vo.status !== "awaiting_payment") continue;
        await t.run("UPDATE vendor_orders SET status='placed' WHERE id=$1", [vo.id]);
        await addEvent(t, vo.id, "placed", "admin", "Payment verified");
      }
    } else {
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

/** Admin refunds a delivered order: reverses the sale and commission. Stock is not returned to the shelf. */
export async function refundDelivered(voId: number, reason: string) {
  await tx(async (t) => {
    const { vo } = await lockByVendorOrder(t, voId);
    if (vo.status !== "delivered") throw conflict("bad_status", "Only delivered orders can be refunded here");
    await t.run("UPDATE vendor_orders SET status='refunded', cancel_reason=$2 WHERE id=$1", [voId, reason]);
    await addEvent(t, voId, "refunded", "admin", reason);
    await creditBills(t, voId, reason);
    await createRefund(t, vo, reason);
    await t.run("INSERT INTO vendor_ledger (vendor_id, vendor_order_id, type, amount) VALUES ($1,$2,'sale_reversal',$3)", [vo.vendorId, voId, -vo.subtotal]);
    if (vo.commission)
      await t.run("INSERT INTO vendor_ledger (vendor_id, vendor_order_id, type, amount) VALUES ($1,$2,'commission_reversal',$3)", [vo.vendorId, voId, vo.commission]);
    await platformEntry(t, voId, "commission_reversal", -vo.commission);
    await platformEntry(t, voId, "delivery_fee_reversal", -vo.deliveryShare);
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

/** Full order view. `where` is trusted SQL written in this codebase, never user input. */
export async function loadOrders(where: string, params: unknown[], opts: { limit?: number; offset?: number; audience: "customer" | "admin" }) {
  const rows = await db.many(
    `SELECT o.*, 'SM' || (100000 + o.id) AS code, u.phone AS customer_phone, u.name AS customer_name,
       (SELECT json_agg(x ORDER BY x.id) FROM (
          SELECT vo.*, v.store_name, ow.phone AS store_phone,
            (SELECT json_agg(i ORDER BY i.id) FROM order_items i WHERE i.vendor_order_id = vo.id) AS items,
            (SELECT json_agg(e ORDER BY e.id) FROM order_events e WHERE e.vendor_order_id = vo.id) AS events,
            (SELECT row_to_json(r) FROM refunds r WHERE r.vendor_order_id = vo.id) AS refund,
            (SELECT coalesce(json_agg(n.number ORDER BY n.id), '[]') FROM invoices n WHERE n.vendor_order_id = vo.id) AS bills
          FROM vendor_orders vo JOIN vendors v ON v.id = vo.vendor_id JOIN users ow ON ow.id = v.owner_user_id
          WHERE vo.order_id = o.id) x) AS vendor_orders,
       (SELECT row_to_json(p) FROM (SELECT id, utr, amount, status, note, created_at, screenshot IS NOT NULL AS has_screenshot
          FROM payments WHERE order_id = o.id ORDER BY id DESC LIMIT 1) p) AS payment
     FROM orders o JOIN users u ON u.id = o.user_id WHERE ${where} ORDER BY o.id DESC LIMIT ${opts.limit ?? 30} OFFSET ${opts.offset ?? 0}`, params);
  return rows.map((o) => {
    const { idempotencyKey: _k, ...order } = o;
    const vos: Row[] = o.vendorOrders.map((vo: Row) => {
      if (opts.audience === "admin") return vo;
      const { commission: _c, commissionBps: _b, vendorEarning: _e, ...safe } = vo;
      return safe;
    });
    return { ...order, vendorOrders: vos, status: overallStatus(vos), payable: vos.filter((v) => v.status !== "cancelled").reduce((a, v) => a + v.total, 0) };
  });
}

/** One headline status for a multi-shop order: the least advanced part that is still active. */
export function overallStatus(vos: Row[]): string {
  const rank = ["awaiting_payment", "placed", "accepted", "packed", "out_for_delivery", "delivered", "refunded"];
  const active = vos.filter((v) => v.status !== "cancelled").map((v) => rank.indexOf(v.status));
  return active.length ? rank[Math.min(...active)]! : "cancelled";
}

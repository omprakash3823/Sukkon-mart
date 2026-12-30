import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";
import { db, tx, type Row } from "../db.js";
import { ApiError, badRequest, conflict, notFound } from "../lib/http.js";
import { codeOf, onlinePaid, resolveRefund } from "./orders.js";

/**
 * Online payment through Razorpay Payment Links: the customer pays on Razorpay's page in the browser.
 * An order only counts as paid when Razorpay itself says so. What the app or a webhook claims is just a reason to ask.
 */

const keys = () => db.one("SELECT key_id, key_secret, webhook_secret FROM gateway_settings WHERE id=1");
const need = async () => { const k = await keys(); if (!k) throw new ApiError(503, "gateway_not_ready", "Online payment is not set up"); return k; };
class GatewayError extends Error { constructor(public status: number, message: string) { super(message); } }

async function call(k: Row, method: string, path: string, body?: object, headers: Record<string, string> = {}): Promise<any> {
  const r = await fetch(`https://api.razorpay.com/v1${path}`, {
    method, signal: AbortSignal.timeout(15_000), body: body && JSON.stringify(body),
    headers: { authorization: `Basic ${Buffer.from(`${k.keyId}:${k.keySecret}`).toString("base64")}`, "content-type": "application/json", ...headers },
  });
  const b = (await r.json().catch(() => null)) as any;
  if (!r.ok) throw new GatewayError(r.status, String(b?.error?.description ?? `Razorpay answered ${r.status}`).slice(0, 250));
  return b;
}

const owned = async (orderId: number, userId: number) => {
  const o = await db.one("SELECT * FROM orders WHERE id=$1 AND user_id=$2", [orderId, userId]);
  if (!o) throw notFound("Order");
  return o;
};
/** The page where this order is paid. Asking again gives the same page, so nobody can pay twice. */
export async function payLink(orderId: number, userId: number): Promise<string> {
  await owned(orderId, userId);
  const k = await need();
  return tx(async (t) => {
    const o = (await t.one("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [orderId]))!;
    if (o.paymentMethod !== "online" || o.paymentStatus !== "awaiting") throw conflict("payment_state", "This order does not need a payment");
    if (!(await t.one("SELECT 1 FROM vendor_orders WHERE order_id=$1 AND status='awaiting_payment'", [orderId]))) throw conflict("order_cancelled", "This order was cancelled");
    if (!o.paymentDueAt || o.paymentDueAt <= new Date()) throw conflict("order_cancelled", "The time to pay is over. Please order again.");
    const open = await t.one("SELECT url FROM payment_links WHERE order_id=$1 AND status='open'", [orderId]);
    if (open) return open.url as string;
    // Razorpay wants at least 15 minutes. A page that outlives the order is closed by sweepLinks().
    const until = Math.max(Math.floor(Date.now() / 1000) + 17 * 60, Math.ceil(o.paymentDueAt.getTime() / 1000));
    let link;
    try {
      link = await call(k, "POST", "/payment_links", {
        amount: o.total, currency: "INR", accept_partial: false, description: `Sukoon Mart order ${codeOf(orderId)}`,
        reference_id: `${codeOf(orderId)}-${randomBytes(4).toString("hex")}`, expire_by: until, notify: { sms: false, email: false }, reminder_enable: false,
        ...(config.publicUrl.startsWith("https://") && { callback_url: `${config.publicUrl}/paid`, callback_method: "get" }),
      });
    } catch (e) {
      console.error("payment link failed", e);
      throw new ApiError(502, "gateway_failed", "The payment page did not open. Please try again.");
    }
    await t.run("INSERT INTO payment_links (order_id, link_id, url, amount) VALUES ($1,$2,$3,$4)", [orderId, link.id, link.short_url, o.total]);
    return link.short_url as string;
  });
}

/** Asks Razorpay about one page and books what it says. Safe to repeat. `close` also ends a page that nobody has paid. */
async function settle(k: Row, link: Row, close = false) {
  const get = async () => { await db.run("UPDATE payment_links SET checked_at=now() WHERE id=$1", [link.id]); return call(k, "GET", `/payment_links/${encodeURIComponent(link.linkId)}`); };
  let now = await get();
  if (close && now.status === "created") {
    // It may be paid at this very moment. Then cancelling fails, and the second look finds the payment.
    await call(k, "POST", `/payment_links/${encodeURIComponent(link.linkId)}/cancel`).catch((e) => { if (!(e instanceof GatewayError) || e.status >= 500) throw e; });
    now = await get();
  }
  if (now.status === "paid") {
    const payment = (now.payments ?? []).find((p: any) => ["captured", "authorized"].includes(p.status)) ?? now.payments?.[0];
    if (now.amount_paid !== link.amount || now.currency !== "INR" || !payment?.payment_id) throw new Error(`Payment link ${link.linkId} does not match its order`);
    await onlinePaid(link.orderId, link.id, payment.payment_id, link.amount);
  } else if (now.status === "cancelled" || now.status === "expired") await db.run("UPDATE payment_links SET status='closed' WHERE id=$1 AND status='open'", [link.id]);
}
/** The app asks this when the customer comes back. Many taps lead to few questions. */
export async function checkPaid(orderId: number, userId: number) {
  await owned(orderId, userId);
  const link = await db.one("SELECT * FROM payment_links WHERE order_id=$1 AND status='open' AND (checked_at IS NULL OR checked_at < now() - interval '3 seconds')", [orderId]);
  const k = link && (await keys());
  if (k) await settle(k, link!).catch((e) => console.error(`checkPaid: order ${orderId}`, e)); // the app simply asks again
}
/** Every minute, before unpaid orders expire: finds payments nobody told us about, and closes the pages of orders that are over. */
export async function sweepLinks() {
  const k = await keys();
  if (!k) return;
  const rows = await db.many(
    `SELECT l.*, NOT EXISTS (SELECT 1 FROM vendor_orders vo WHERE vo.order_id=l.order_id AND vo.status='awaiting_payment') OR coalesce(o.payment_due_at <= now(), true) AS over
     FROM payment_links l JOIN orders o ON o.id=l.order_id WHERE l.status='open' ORDER BY l.checked_at NULLS FIRST LIMIT 50`);
  for (const l of rows) await settle(k, l, l.over).catch((e) => console.error(`sweepLinks: order ${l.orderId}`, e));
}

export async function webhook(raw: Buffer, signature: string) {
  const k = await need(), mine = createHmac("sha256", k.webhookSecret).update(raw).digest(), theirs = Buffer.from(/^[0-9a-f]{64}$/i.test(signature) ? signature : "", "hex");
  if (theirs.length !== mine.length || !timingSafeEqual(mine, theirs)) throw badRequest("signature", "Wrong signature");
  const linkId = JSON.parse(raw.toString("utf8"))?.payload?.payment_link?.entity?.id;
  const link = typeof linkId === "string" && (await db.one("SELECT * FROM payment_links WHERE link_id=$1 AND status='open'", [linkId]));
  if (link) await settle(k, link);
}

/** Sends the money back the way it came. Razorpay treats a repeat with the same key as the same refund. */
export async function refundOnline(refundId: number) {
  const r = await db.one(
    `SELECT r.id, r.amount, p.utr FROM refunds r JOIN vendor_orders vo ON vo.id=r.vendor_order_id JOIN orders o ON o.id=vo.order_id
       JOIN payments p ON p.order_id=o.id AND p.status='verified' WHERE r.id=$1 AND r.status='pending' AND o.payment_method='online'`, [refundId]);
  if (!r) throw notFound("Pending refund of an online payment");
  const k = await need();
  let done;
  try { done = await call(k, "POST", `/payments/${encodeURIComponent(r.utr)}/refund`, { amount: r.amount, speed: "normal", receipt: `refund-${r.id}` }, { "X-Refund-Idempotency": `sukoon-mart-refund-${r.id}` }); }
  catch (e: any) { throw new ApiError(502, "gateway_failed", `Razorpay did not make the refund: ${String(e?.message ?? e).slice(0, 200)}`); }
  await resolveRefund(refundId, "processed", String(done.id));
}

/* ---------- admin panel ---------- */
/** The key secret is never sent back. The webhook secret is ours, and the owner has to copy it to Razorpay. */
export async function gatewayStatus() {
  const k = await keys(), { onlineEnabled } = (await db.one("SELECT online_enabled FROM settings WHERE id=1"))!;
  return { configured: !!k, enabled: onlineEnabled, keyId: k?.keyId ?? "", test: !!k?.keyId.startsWith("rzp_test_"), webhookUrl: k ? `${config.publicUrl}/api/v1/payments/razorpay` : null, webhookSecret: k?.webhookSecret ?? null };
}
export async function saveGateway(b: { keyId: string; keySecret: string; enabled: boolean }) {
  const old = await keys(), k: Row = { keyId: b.keyId, keySecret: b.keySecret || (old?.keyId === b.keyId ? old.keySecret : "") };
  if (!k.keySecret) throw badRequest("validation", "Enter the key secret that belongs to this key ID");
  if (old && old.keyId !== b.keyId && (await db.one("SELECT 1 FROM payment_links WHERE status='open'"))) throw conflict("links_open", "Customers are paying right now with the old key. Turn online payment off, wait until those orders are paid or cancelled, and then change the key.");
  try { await call(k, "GET", "/payments?count=1"); }
  catch (e: any) { throw badRequest("gateway_failed", `Razorpay did not accept these keys: ${String(e?.message ?? e).slice(0, 200)}`); }
  await tx(async (t) => {
    await t.run("INSERT INTO gateway_settings (key_id, key_secret, webhook_secret) VALUES ($1,$2,$3) ON CONFLICT (id) DO UPDATE SET key_id=$1, key_secret=$2, updated_at=now()", [k.keyId, k.keySecret, randomBytes(24).toString("hex")]);
    await t.run("UPDATE settings SET online_enabled=$1", [b.enabled]);
  });
}

import { z } from "zod";
import { db, tx, type Db, type Row } from "../db.js";
import { badRequest, conflict, f, notFound } from "../lib/http.js";
import { codeOf, refundDelivered } from "./orders.js";
import { flushPush, notify } from "./push.js";

/**
 * Giving something back, for money or for a new one:
 * requested > approved > collected > done. The shop or the admin approves and collects. Only the admin declines, and only the admin gives money back.
 */

export const returnBody = z.object({
  vendorOrderId: z.coerce.number().int().positive(), kind: z.enum(["return", "replace"], { error: "Choose refund or replacement" }), detail: f.text("Reason", 500),
  items: z.string().max(5000).transform((s, c) => { try { return JSON.parse(s); } catch { c.addIssue({ code: "custom", message: "Choose what to return" }); return z.NEVER; } }).pipe(f.itemQtys.min(1, "Choose what to return")), // a form with a photo only carries text
});
export const declineBody = z.object({ reply: f.text("Reason", 300) });

async function tell(t: Db, r: Row, title: string, body: string) {
  await notify(t, { userId: r.userId, side: "customer", orderId: r.orderId, tag: `return-${r.id}`, title, body: `${codeOf(r.orderId)}: ${body}` });
}
const WORD: Record<string, string> = { return: "return", replace: "replacement" };

/** Everything that can be wrong, before a photo is stored. Checked again when it is saved. */
export async function assertMayReturn(orderId: number, userId: number, b: z.infer<typeof returnBody>, t: Db = db): Promise<Row> {
  const vo = await t.one(
    `SELECT vo.*, s.return_days, vo.delivered_at < now() - make_interval(days => s.return_days) AS too_late FROM vendor_orders vo JOIN orders o ON o.id=vo.order_id CROSS JOIN settings s
     WHERE vo.id=$1 AND o.id=$2 AND o.user_id=$3`, [b.vendorOrderId, orderId, userId]);
  if (!vo) throw notFound("Order");
  if (!vo.returnDays) throw conflict("no_returns", "Returns are not possible. If something is wrong, use Report a problem.");
  if (vo.status !== "delivered") throw conflict("bad_status", "Only delivered orders can be returned");
  if (vo.tooLate) throw conflict("too_late", `Returns are possible within ${vo.returnDays} days of delivery`);
  if (await t.one("SELECT 1 FROM returns WHERE vendor_order_id=$1 AND status IN ('requested','approved','collected')", [vo.id])) throw conflict("already_open", "There is already a return for this order. Wait until it is finished.");
  const items = await t.many("SELECT i.id, i.name, i.qty - i.refunded_qty AS left, c.is_returnable FROM order_items i JOIN products p ON p.id=i.product_id JOIN categories c ON c.id=p.category_id WHERE i.vendor_order_id=$1", [vo.id]);
  for (const { id, qty } of b.items) {
    const i = items.find((x) => x.id === id);
    if (!i) throw notFound("Item");
    if (!i.isReturnable) throw conflict("not_returnable", `${i.name} cannot be returned. If something is wrong with it, use Report a problem.`);
    if (qty > i.left) throw badRequest("too_many", `Only ${i.left} of ${i.name} can be returned`);
  }
  return vo;
}
export async function requestReturn(orderId: number, userId: number, b: z.infer<typeof returnBody>, photo: string | null) {
  await tx(async (t) => {
    await t.one("SELECT id FROM orders WHERE id=$1 FOR UPDATE", [orderId]); // one request at a time
    const vo = await assertMayReturn(orderId, userId, b, t);
    const { id } = (await t.one("INSERT INTO returns (vendor_order_id, user_id, kind, detail, photo) VALUES ($1,$2,$3,$4,$5) RETURNING id", [vo.id, userId, b.kind, b.detail, photo]))!;
    for (const i of b.items) await t.run("INSERT INTO return_items (return_id, order_item_id, qty) VALUES ($1,$2,$3)", [id, i.id, i.qty]);
    const { shop, owner } = (await t.one("SELECT v.owner_user_id AS shop, (SELECT owner_user_id FROM vendors WHERE is_platform_store) AS owner FROM vendors v WHERE v.id=$1", [vo.vendorId]))!;
    for (const to of new Set([shop, owner])) if (to) await notify(t, { userId: to, side: "shop", orderId, tag: `return-${id}`, title: b.kind === "replace" ? "Replacement requested" : "Return requested", body: `${codeOf(orderId)}, under Past orders: ${b.detail.slice(0, 120)}` });
  });
  void flushPush();
}

/** Locks the order first, like every change to an order. */
async function open(t: Db, id: number, vendorId?: number): Promise<Row> {
  const ref = await t.one("SELECT vo.order_id FROM returns r JOIN vendor_orders vo ON vo.id=r.vendor_order_id WHERE r.id=$1 AND ($2::int IS NULL OR vo.vendor_id=$2)", [id, vendorId ?? null]);
  if (!ref) throw notFound("Return");
  await t.one("SELECT id FROM orders WHERE id=$1 FOR UPDATE", [ref.orderId]);
  return { ...(await t.one("SELECT * FROM returns WHERE id=$1", [id]))!, orderId: ref.orderId };
}
const wrongStep = () => conflict("bad_status", "This return has changed. Please look at it again.");
const STEPS: Record<string, { from: string; title: string; body: string }> = {
  approved: { from: "requested", title: "Return approved", body: "Keep the product ready. The shop will collect it" },
  collected: { from: "approved", title: "Product collected", body: "The shop has the product back" },
};
export async function moveReturn(id: number, to: "approved" | "collected", vendorId?: number) {
  await tx(async (t) => {
    const r = await open(t, id, vendorId), s = STEPS[to]!;
    if (r.status === to) return; // repeated tap
    if (r.status !== s.from) throw wrongStep();
    await t.run("UPDATE returns SET status=$2 WHERE id=$1", [id, to]);
    await tell(t, r, s.title, s.body);
  });
  void flushPush();
}
/** The new one has been given, so it leaves the shelf. */
export async function finishReplacement(id: number, vendorId?: number) {
  await tx(async (t) => {
    const r = await open(t, id, vendorId);
    if (r.status === "done") return;
    if (r.kind !== "replace" || r.status !== "collected") throw wrongStep();
    await t.run("UPDATE returns SET status='done', closed_at=now() WHERE id=$1", [id]);
    await t.many("SELECT p.id FROM products p WHERE p.id IN (SELECT i.product_id FROM return_items ri JOIN order_items i ON i.id=ri.order_item_id WHERE ri.return_id=$1) ORDER BY p.id FOR UPDATE", [id]);
    await t.run("UPDATE products p SET stock=greatest(0, p.stock - ri.qty) FROM return_items ri JOIN order_items i ON i.id=ri.order_item_id WHERE ri.return_id=$1 AND p.id=i.product_id", [id]);
    await tell(t, r, "Replacement delivered", "Your return is finished");
  });
  void flushPush();
}
/** Creates the refund of exactly these items. The money itself is then sent under Refunds, as always. */
export async function refundReturn(id: number) {
  const r = await db.one("SELECT r.*, (SELECT json_agg(json_build_object('id', order_item_id, 'qty', qty)) FROM return_items WHERE return_id=r.id) AS items FROM returns r WHERE r.id=$1", [id]);
  if (!r) throw notFound("Return");
  if (r.kind !== "return" || r.status !== "collected") throw wrongStep();
  await refundDelivered(r.vendorOrderId, "Returned", { items: r.items, delivery: false }, async (t) => {
    if (!(await t.run("UPDATE returns SET status='done', closed_at=now() WHERE id=$1 AND status='collected'", [id]))) throw wrongStep();
  });
}
export async function declineReturn(id: number, reply: string) {
  await tx(async (t) => {
    const r = await open(t, id);
    if (!["requested", "approved", "collected"].includes(r.status)) throw wrongStep();
    await t.run("UPDATE returns SET status='declined', reply=$2, closed_at=now() WHERE id=$1", [id, reply]);
    await tell(t, r, "Return not accepted", reply);
  });
  void flushPush();
}
export async function withdrawReturn(id: number, orderId: number, userId: number) {
  const n = await db.run("UPDATE returns r SET status='withdrawn', closed_at=now() FROM vendor_orders vo WHERE r.id=$1 AND r.user_id=$2 AND r.status IN ('requested','approved') AND vo.id=r.vendor_order_id AND vo.order_id=$3", [id, userId, orderId]);
  if (!n) throw wrongStep();
}

export const returnPhoto = async (id: number, vendorId?: number): Promise<string> => {
  const r = await db.one("SELECT r.photo FROM returns r JOIN vendor_orders vo ON vo.id=r.vendor_order_id WHERE r.id=$1 AND ($2::int IS NULL OR vo.vendor_id=$2)", [id, vendorId ?? null]);
  if (!r?.photo) throw notFound("Photo");
  return r.photo;
};
export const returnList = (status: string, limit: number, offset: number) => db.many(
  `SELECT r.id, r.kind, r.detail, r.status, r.reply, r.created_at, r.photo IS NOT NULL AS has_photo, 'SM' || (100000 + vo.order_id) AS order_code, u.name, u.phone, v.store_name, ow.phone AS store_phone,
     (SELECT string_agg(ri.qty || ' × ' || i.name || ' (' || i.unit || ')', ', ' ORDER BY i.id) FROM return_items ri JOIN order_items i ON i.id=ri.order_item_id WHERE ri.return_id=r.id) AS items
   FROM returns r JOIN vendor_orders vo ON vo.id=r.vendor_order_id JOIN users u ON u.id=r.user_id JOIN vendors v ON v.id=vo.vendor_id JOIN users ow ON ow.id=v.owner_user_id
   WHERE ($1='' OR r.status=$1) ORDER BY (r.status IN ('requested','approved','collected')) DESC, r.id DESC LIMIT $2 OFFSET $3`, [status, limit, offset]);

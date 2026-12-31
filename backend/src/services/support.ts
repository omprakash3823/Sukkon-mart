import { db } from "../db.js";

/** Everything a customer asked about, in one place: problems, returns and refunds with where each of them stands. */
export async function supportList(userId: number) {
  const CODE = "vo.order_id, 'SM' || (100000 + vo.order_id) AS order_code, v.store_name";
  const [problems, returns, refunds] = await Promise.all([
    db.many(`SELECT c.id, c.kind, c.detail, c.status, c.reply, c.created_at, c.closed_at, c.photo IS NOT NULL AS has_photo, ${CODE}
      FROM complaints c JOIN vendor_orders vo ON vo.id=c.vendor_order_id JOIN vendors v ON v.id=vo.vendor_id WHERE c.user_id=$1 ORDER BY (c.status='open') DESC, c.id DESC LIMIT 50`, [userId]),
    db.many(`SELECT r.id, r.kind, r.detail, r.status, r.reply, r.created_at, r.closed_at, r.photo IS NOT NULL AS has_photo, ${CODE},
        (SELECT string_agg(ri.qty || ' × ' || i.name, ', ' ORDER BY i.id) FROM return_items ri JOIN order_items i ON i.id=ri.order_item_id WHERE ri.return_id=r.id) AS items
      FROM returns r JOIN vendor_orders vo ON vo.id=r.vendor_order_id JOIN vendors v ON v.id=vo.vendor_id WHERE r.user_id=$1 AND r.status<>'withdrawn' ORDER BY (r.status IN ('requested','approved','collected')) DESC, r.id DESC LIMIT 50`, [userId]),
    db.many(`SELECT f.id, f.amount, f.status, f.reference, f.reason, f.detail, f.created_at, f.processed_at, o.payment_method, ${CODE}
      FROM refunds f JOIN vendor_orders vo ON vo.id=f.vendor_order_id JOIN orders o ON o.id=vo.order_id JOIN vendors v ON v.id=vo.vendor_id WHERE o.user_id=$1 ORDER BY (f.status='pending') DESC, f.id DESC LIMIT 50`, [userId]),
  ]);
  return { problems, returns, refunds };
}

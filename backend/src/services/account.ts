import { db, tx, type Db, type Row } from "../db.js";
import { badRequest, conflict, notFound } from "../lib/http.js";
import { passwordMatches, sendDeleteCode, useCode } from "./auth.js";
import { deletedEmail } from "./emails.js";
import { issueBills, TOO_OLD } from "./invoices.js";
import { sendMail } from "./mailer.js";
import { endActive } from "./range.js";
import { removeReviewsOf } from "./reviews.js";
import { endRiding } from "./riders.js";

/** Deleting an account: everything personal goes; bills and money records stay, because tax law requires them. */

const OPEN = "'awaiting_payment','placed','accepted','packed','out_for_delivery'";
const rs = (paise: number) => `₹${(Math.abs(paise) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** Nobody loses an order or money by deleting too early. */
async function assertFinished(t: Db, userId: number, shop: Row | undefined) {
  if (await t.one(`SELECT 1 FROM vendor_orders vo JOIN orders o ON o.id=vo.order_id WHERE o.user_id=$1 AND vo.status IN (${OPEN})`, [userId]))
    throw conflict("open_orders", "You have an order that is not finished. Wait until it is delivered, or cancel it first.");
  if (await t.one("SELECT 1 FROM refunds r JOIN vendor_orders vo ON vo.id=r.vendor_order_id JOIN orders o ON o.id=vo.order_id WHERE o.user_id=$1 AND r.status='pending'", [userId]))
    throw conflict("refund_pending", "A refund is on its way to you. You can delete your account once you have received it.");
  if (await t.one("SELECT 1 FROM returns r JOIN vendor_orders vo ON vo.id=r.vendor_order_id WHERE r.status IN ('requested','approved','collected') AND (r.user_id=$1 OR vo.vendor_id=$2)", [userId, shop?.id ?? null]))
    throw conflict("return_open", "There is a return that is not finished. Wait until it is closed.");
  if (!shop) return;
  if (shop.isPlatformStore) throw conflict("own_store", "This login owns Sukoon Mart's own store, so it cannot be deleted.");
  if (await t.one(`SELECT 1 FROM vendor_orders WHERE vendor_id=$1 AND status IN (${OPEN})`, [shop.id])) throw conflict("open_orders", "Your shop has orders that are not finished. Deliver or cancel them first.");
  const { balance } = (await t.one("SELECT coalesce(sum(amount),0) AS balance FROM vendor_ledger WHERE vendor_id=$1", [shop.id]))!;
  if (balance) throw conflict("balance", `${balance > 0 ? `Sukoon Mart still owes you ${rs(balance)}` : `You still owe Sukoon Mart ${rs(balance)}`}. Please settle this with support first.`);
}

/**
 * Empties the delivery details of finished orders. The bill has its own copy. An order whose bill is still missing a
 * tax detail keeps the name and address the bill needs, and the hourly job empties it once the bill exists.
 */
async function emptyOrders(t: Db, userId: number) {
  for (const { id } of await t.many("SELECT id FROM orders WHERE user_id=$1 AND NOT address ? 'deleted' ORDER BY id FOR UPDATE", [userId])) {
    let billed = true;
    for (const vo of await t.many("SELECT id FROM vendor_orders WHERE order_id=$1 AND status='delivered'", [id])) {
      const problem = await issueBills(t, vo.id);
      if (problem && problem !== TOO_OLD) billed = false;
    }
    const empty = { label: "", phone: "", landmark: "", lat: null, lng: null, ...(billed && { recipient: "Deleted customer", line1: "", deleted: true }) };
    await t.run(`UPDATE orders SET address = address || $2::jsonb, note='' ${billed ? ", buyer_name='', buyer_address='', buyer_gstin=''" : ""} WHERE id=$1`, [id, JSON.stringify(empty)]);
  }
}
export async function finishDeletions() {
  for (const { id } of await db.many("SELECT DISTINCT u.id FROM users u JOIN orders o ON o.user_id=u.id WHERE u.deleted_at IS NOT NULL AND NOT o.address ? 'deleted' LIMIT 100"))
    await tx((t) => emptyOrders(t, id)).catch((e) => console.error(`finishDeletions: user ${id}`, e));
}

export async function deleteAccount(userId: number) {
  const email = await tx(async (t) => {
    const user = await t.one("SELECT email, email_verified_at, phone FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE", [userId]);
    if (!user) throw notFound("Account");
    const shop = await t.one("SELECT id, is_platform_store FROM vendors WHERE owner_user_id=$1 FOR UPDATE", [userId]);
    await assertFinished(t, userId, shop);
    if (shop) {
      // The shop's name, address and GST number stay: they are on its customers' bills.
      await endActive(t, shop.id, "Account deleted");
      await t.run("UPDATE range_requests SET status='withdrawn', ended_at=now() WHERE vendor_id=$1 AND status IN ('pending','offered')", [shop.id]);
      await t.run("UPDATE products SET is_deleted=true, updated_at=now() WHERE vendor_id=$1 AND NOT is_deleted", [shop.id]);
      await t.run("UPDATE vendors SET status='suspended', status_note='Closed: the owner deleted the account', is_open=false, payout_upi='', bank_holder='', bank_account='', bank_ifsc='', lat=NULL, lng=NULL WHERE id=$1", [shop.id]);
    }
    await endRiding(t, userId);
    if (shop) await t.run("UPDATE riders SET is_active=false WHERE vendor_id=$1", [shop.id]);
    await emptyOrders(t, userId);
    const shots = await t.many("SELECT p.id, p.screenshot FROM payments p JOIN orders o ON o.id=p.order_id WHERE o.user_id=$1 AND p.screenshot IS NOT NULL", [userId]);
    await t.run("UPDATE payments SET screenshot=NULL WHERE id = ANY($1)", [shots.map((p) => p.id)]);
    await t.run("DELETE FROM files WHERE NOT is_public AND name = ANY($1)", [shots.map((p) => p.screenshot)]);
    const photos = await t.many("SELECT photo FROM complaints WHERE user_id=$1 AND photo IS NOT NULL UNION ALL SELECT photo FROM returns WHERE user_id=$1 AND photo IS NOT NULL", [userId]);
    await t.run("DELETE FROM files WHERE NOT is_public AND name = ANY($1)", [photos.map((p) => p.photo)]);
    await removeReviewsOf(t, userId);
    for (const table of ["complaints", "returns", "wishlist", "stock_alerts", "addresses", "sessions", "notifications", "otp_codes", "rider_places", "wallet_ledger"]) await t.run(`DELETE FROM ${table} WHERE user_id=$1`, [userId]);
    if (user.email) await t.run("DELETE FROM email_codes WHERE email=lower($1)", [user.email]);
    // The number and email become free, so the person can sign up again later as someone new.
    await t.run(`UPDATE users SET phone='deleted-' || id, name='Deleted account', email='', email_verified_at=NULL, password_hash=NULL, is_blocked=true, phone_verified_at=NULL,
      business_gstin='', business_name='', business_address='', refund_upi='', referral_code=NULL, deleted_at=now() WHERE id=$1`, [userId]);
    return user.emailVerifiedAt ? (user.email as string) : null;
  });
  if (email) sendMail(deletedEmail(email)).catch((e) => console.error("account deleted email failed", e));
}

/** In the app: the password again, so a phone left lying around is not enough. */
export async function deleteWithPassword(userId: number, password: string) {
  const u = await db.one("SELECT password_hash FROM users WHERE id=$1", [userId]);
  if (!passwordMatches(password, u?.passwordHash)) throw badRequest("bad_password", "Wrong password");
  await deleteAccount(userId);
}
/** On the web page, for people who no longer have the app or the password. */
export const requestDeleteCode = sendDeleteCode;
export async function deleteWithCode(email: string, code: string) {
  await useCode(email, "delete", code);
  const u = await db.one("SELECT id FROM users WHERE lower(email)=$1 AND email_verified_at IS NOT NULL AND NOT is_blocked", [email]);
  if (!u) throw badRequest("code_wrong", "Incorrect code");
  await deleteAccount(u.id);
}

import { randomInt } from "node:crypto";
import { db, tx, type Db, type Row } from "../db.js";
import { badRequest, notFound } from "../lib/http.js";
import { flushPush, notify } from "./push.js";

/**
 * Money a customer can use for the next order: rewards for inviting friends, and what you give by hand. It cannot be paid out.
 * wallet_ledger is append-only and the balance is its sum. Whoever spends holds the lock on the user's row.
 */

export const balanceOf = async (t: Db, userId: number): Promise<number> => (await t.one("SELECT coalesce(sum(amount),0) AS n FROM wallet_ledger WHERE user_id=$1", [userId]))!.n;
export const walletEntry = async (t: Db, userId: number, type: "referral" | "welcome" | "spent" | "returned" | "admin", amount: number, orderId: number | null = null, note = "") => {
  if (amount) await t.run("INSERT INTO wallet_ledger (user_id, type, amount, order_id, note) VALUES ($1,$2,$3,$4,$5)", [userId, type, amount, orderId, note]);
};
/** The most the wallet pays of an order. Something always stays to pay, because a payment of ₹0 is not possible. */
export const usable = (balance: number, goods: number, settings: Row) => Math.max(0, Math.min(balance, Math.floor((goods * settings.walletMaxBps) / 10_000), goods - 100));

const rs = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/* ---------- inviting friends ---------- */
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // without letters that look like digits
const PER_MONTH = 20; // more friends than this in 30 days is not normal
async function codeFor(userId: number): Promise<string> {
  for (;;) {
    const code = Array.from({ length: 7 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
    const r = await db.one("UPDATE users SET referral_code=coalesce(referral_code,$2) WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM users WHERE referral_code=$2) RETURNING referral_code", [userId, code]);
    if (r) return r.referralCode;
  }
}
/** Who gave this code. Checked before an account is made, so that a typing mistake can still be corrected. */
export async function inviter(code: string): Promise<number | null> {
  if (!code) return null;
  const u = await db.one("SELECT id FROM users WHERE referral_code=$1 AND NOT is_blocked AND deleted_at IS NULL", [code]);
  if (!u) throw badRequest("referral_code", "This invite code does not exist. Check it, or leave it empty.");
  return u.id;
}
const active = (s: Row) => s.referralReward + s.referralWelcome > 0;

/** Both get their reward when the friend's first order has been delivered, so an empty account earns nothing. Runs with the order locked. */
export async function rewardReferral(t: Db, order: Row, subtotal: number, s: Row) {
  if (!active(s) || subtotal < s.referralMinOrder) return;
  const friend = await t.one(
    `UPDATE users SET referral_done_at=now() WHERE id=$1 AND referred_by IS NOT NULL AND referral_done_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM vendor_orders vo JOIN orders o ON o.id=vo.order_id WHERE o.user_id=$1 AND o.id<>$2 AND vo.status IN ('delivered','refunded')) RETURNING id, name, referred_by`, [order.userId, order.id]);
  if (!friend) return;
  const by = await t.one(
    `SELECT u.id, u.phone, (SELECT count(*) FROM wallet_ledger w WHERE w.user_id=u.id AND w.type='referral' AND w.created_at > now() - interval '30 days') AS lately
     FROM users u WHERE u.id=$1 AND NOT u.is_blocked AND u.deleted_at IS NULL`, [friend.referredBy]);
  if (!by || by.phone === order.address.phone) return; // someone who invites themselves
  const give = async (userId: number, type: "referral" | "welcome", amount: number, title: string) => {
    if (!amount) return;
    await walletEntry(t, userId, type, amount, type === "welcome" ? order.id : null); // the friend's order is not the inviter's business
    await notify(t, { userId, side: "customer", tag: `wallet-${type}-${friend.id}`, title, body: `${rs(amount)} is in your wallet. Use it for your next order` });
  };
  await give(friend.id, "welcome", s.referralWelcome, "Welcome reward");
  if (by.lately < PER_MONTH) await give(by.id, "referral", s.referralReward, "Your friend placed the first order");
}

/* ---------- what the customer and the admin see ---------- */
export async function walletPage(userId: number) {
  const s = (await db.one("SELECT referral_reward, referral_welcome, referral_min_order, wallet_max_bps FROM settings"))!, on = active(s);
  const u = (await db.one("SELECT referral_code, (SELECT count(*) FROM users f WHERE f.referred_by=u.id) AS invited, (SELECT count(*) FROM wallet_ledger w WHERE w.user_id=u.id AND w.type='referral') AS rewarded FROM users u WHERE id=$1", [userId]))!;
  return {
    balance: await balanceOf(db, userId), maxPercent: Math.floor(s.walletMaxBps / 100),
    invite: on ? { code: u.referralCode ?? (await codeFor(userId)), reward: s.referralReward, welcome: s.referralWelcome, minOrder: s.referralMinOrder, invited: u.invited, rewarded: u.rewarded } : null,
    entries: await db.many("SELECT w.id, w.type, w.amount, w.note, w.created_at, CASE WHEN w.order_id IS NOT NULL THEN 'SM' || (100000 + w.order_id) END AS order_code FROM wallet_ledger w WHERE user_id=$1 ORDER BY id DESC LIMIT 100", [userId]),
  };
}
/** Goodwill from you, or a correction. The balance never goes below zero. */
export async function adjustWallet(userId: number, amount: number, note: string) {
  await tx(async (t) => {
    if (!(await t.one("SELECT 1 FROM users WHERE id=$1 AND deleted_at IS NULL FOR NO KEY UPDATE", [userId]))) throw notFound("Customer");
    const balance = await balanceOf(t, userId);
    if (balance + amount < 0) throw badRequest("too_much", `There is only ${rs(balance)} in this wallet`);
    await walletEntry(t, userId, "admin", amount, null, note);
    if (amount > 0) await notify(t, { userId, side: "customer", tag: "wallet", title: "Money in your wallet", body: `${rs(amount)}: ${note}` });
  });
  void flushPush();
}

import { db, type Db } from "../db.js";
import { alertEmail } from "./emails.js";
import { sendMail } from "./mailer.js";
import { notify } from "./push.js";

/** Tells you, the owner of Sukoon Mart, that something waits for you: on the phone where your own store is logged in, and by email. */

const OWNER = "FROM vendors v JOIN users u ON u.id=v.owner_user_id WHERE v.is_platform_store";
export async function tellAdmin(t: Db, n: { orderId?: number; tag: string; title: string; body: string; ring?: boolean }) {
  const own = await t.one(`SELECT u.id ${OWNER}`);
  if (own) await notify(t, { ...n, userId: own.id, side: "shop" });
}
/** After the change is saved. Nobody waits for the email, and an email that fails changes nothing. */
export function mailAdmin(title: string, body: string) {
  void (async () => {
    const r = await db.one(`SELECT coalesce(nullif((SELECT alert_email FROM settings), ''), (SELECT u.email ${OWNER} AND u.email_verified_at IS NOT NULL)) AS "to"`);
    if (r?.to) await sendMail(alertEmail(r.to, title, body));
  })().catch((e) => console.error("alert email failed", e));
}

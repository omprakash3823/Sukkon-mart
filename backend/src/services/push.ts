import { createSign } from "node:crypto";
import { db, type Db, type Row } from "../db.js";
import { ApiError, badRequest } from "../lib/http.js";

/** Push notifications through Firebase Cloud Messaging (HTTP v1). */

const APP = "com.sukoonmart.customer";
const RETRY_MINUTES = 15; // later than this, "new order" is no longer news

export interface Note { userId: number; side: "customer" | "shop" | "rider"; orderId?: number; productId?: number; tag: string; title: string; body: string; ring?: boolean }
/** Call inside the transaction that makes the change; call flushPush() after it. */
export const notify = (t: Db, n: Note) =>
  t.run("INSERT INTO notifications (user_id, side, order_id, product_id, tag, title, body, ring) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [n.userId, n.side, n.orderId ?? null, n.productId ?? null, n.tag, n.title, n.body, !!n.ring]);

type Keys = { projectId: string; clientEmail: string; privateKey: string };
const settingsRow = () => db.one("SELECT project_id, client_email, private_key, app_id, api_key, sender_id FROM push_settings WHERE id=1");

/* ---------- Firebase ---------- */
let cached: { key: string; token: string; until: number } | null = null;
async function accessToken(k: Keys): Promise<string> {
  if (cached && cached.key === k.privateKey && cached.until > Date.now()) return cached.token;
  const now = Math.floor(Date.now() / 1000), part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: k.clientEmail, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(k.privateKey, "base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
  });
  if (!r.ok) throw new Error(`Google answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const b = (await r.json()) as { access_token: string; expires_in: number };
  cached = { key: k.privateKey, token: b.access_token, until: Date.now() + (b.expires_in - 300) * 1000 };
  return b.access_token;
}
async function post(k: Keys, body: object) {
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${k.projectId}/messages:send`, {
    method: "POST", signal: AbortSignal.timeout(15_000),
    headers: { authorization: `Bearer ${await accessToken(k)}`, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return { status: r.status, text: r.ok ? "" : (await r.text()).slice(0, 600) };
}

type Result = "sent" | "gone" | "refused" | "retry";
async function sendTo(k: Keys, token: string, n: Row): Promise<Result> {
  try {
    const { status, text } = await post(k, { message: {
      token, notification: { title: n.title, body: n.body },
      data: { side: n.side, ...(n.orderId && { orderId: String(n.orderId) }), ...(n.productId && { productId: String(n.productId) }) },
      android: { priority: n.broadcastId ? "NORMAL" : "HIGH", ttl: n.ring ? "900s" : "86400s", notification: { channel_id: n.ring ? "new_orders" : n.broadcastId ? "offers" : "orders", tag: n.tag } },
    } });
    if (status < 300) return "sent";
    if (status === 404 || /UNREGISTERED|SENDER_ID_MISMATCH/.test(text)) return "gone"; // app removed, or registered with another Firebase project
    console.error(`push: Firebase answered ${status}: ${text}`);
    return status === 400 ? "refused" : "retry";
  } catch (e) {
    console.error("push failed", e);
    return "retry";
  }
}
/** Sends to every phone the person is logged in on. */
async function deliver(k: Keys, n: Row): Promise<Result[]> {
  const phones = await db.many(
    "SELECT s.token_hash, s.push_token FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.user_id=$1 AND s.push_token IS NOT NULL AND s.expires_at > now() AND NOT u.is_blocked", [n.userId]);
  return Promise.all(phones.map(async (p) => {
    const r = await sendTo(k, p.pushToken, n);
    if (r === "gone") await db.run("UPDATE sessions SET push_token=NULL WHERE token_hash=$1 AND push_token=$2", [p.tokenHash, p.pushToken]);
    return r;
  }));
}

/* ---------- the queue ---------- */
async function flush() {
  const k = await settingsRow();
  if (!k) return;
  for (;;) {
    // Taking a row also moves its next try, so a crash or a second server neither loses it nor sends it twice at once.
    const rows = await db.many(
      `UPDATE notifications SET attempts=attempts+1, next_try_at=now() + interval '1 minute' WHERE id IN (
         SELECT id FROM notifications WHERE done_at IS NULL AND next_try_at <= now() AND (created_at > now() - interval '${RETRY_MINUTES} minutes'
           OR (broadcast_id IS NOT NULL AND attempts < 5 AND created_at > now() - interval '12 hours'))
         ORDER BY broadcast_id IS NOT NULL, id LIMIT 20 FOR UPDATE SKIP LOCKED) RETURNING *`);
    if (!rows.length) return;
    await Promise.all(rows.map(async (n) => {
      const results = await deliver(k as unknown as Keys, n);
      if (results.includes("sent") || !results.includes("retry")) await db.run("UPDATE notifications SET done_at=now() WHERE id=$1", [n.id]);
    }));
  }
}
let running: Promise<void> | null = null, again = false;
/** Never throws and never makes an order wait: callers don't need to await it. */
export function flushPush(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    do { again = false; await flush().catch((e) => console.error("flushPush", e)); } while (again);
  })().finally(() => { running = null; });
  return running;
}
/** They stay a month, because the app shows them as a list. */
export const cleanPush = async () => {
  await db.run("DELETE FROM notifications WHERE created_at < now() - interval '30 days'");
  await db.run("DELETE FROM rider_places WHERE seen_at < now() - interval '1 hour'");
  await db.run("DELETE FROM rider_duty WHERE seen_at < now() - interval '1 hour'");
  await db.run("DELETE FROM delivery_offers WHERE created_at < now() - interval '7 days'");
};

/* ---------- phones ---------- */
/** What the app needs to register with Firebase. Nothing secret. */
export async function pushConfig() {
  const s = await settingsRow();
  return { config: s ? { projectId: s.projectId, appId: s.appId, apiKey: s.apiKey, senderId: s.senderId } : null };
}
export async function registerPhone(sessionHash: string, token: string) {
  await db.run("UPDATE sessions SET push_token=NULL WHERE push_token=$1 AND token_hash<>$2", [token, sessionHash]); // someone else used this phone before
  await db.run("UPDATE sessions SET push_token=$1 WHERE token_hash=$2", [token, sessionHash]);
}

/* ---------- admin panel ---------- */
export async function pushStatus() {
  const s = await settingsRow();
  const { phones } = (await db.one("SELECT count(DISTINCT user_id) AS phones FROM sessions WHERE push_token IS NOT NULL AND expires_at > now()"))!;
  return { configured: !!s, projectId: s?.projectId ?? null, people: phones };
}
function json(text: string, what: string): any {
  try { return JSON.parse(text); } catch { throw badRequest("validation", `The ${what} file is not complete. Choose the file you downloaded, without changing it.`); }
}
/** Takes the two files exactly as Firebase gives them, and only saves what Firebase accepts. */
export async function savePush(b: { serviceAccount: string; googleServices: string }) {
  const sa = json(b.serviceAccount, "private key"), gs = json(b.googleServices, "google-services.json");
  if (sa?.type !== "service_account" || !sa.private_key || !sa.client_email || !/^[a-z0-9-]{4,40}$/.test(sa.project_id ?? ""))
    throw badRequest("validation", "The private key file is the wrong one. In Firebase open Project settings > Service accounts > Generate new private key.");
  const client = Array.isArray(gs?.client) ? gs.client.find((c: any) => c?.client_info?.android_client_info?.package_name === APP) : null;
  const appId = client?.client_info?.mobilesdk_app_id, apiKey = client?.api_key?.[0]?.current_key, senderId = gs?.project_info?.project_number;
  if (!appId || !apiKey || !senderId) throw badRequest("validation", `google-services.json has no app named ${APP}. Add an Android app with exactly this package name in Firebase and download the file again.`);
  if (gs.project_info.project_id !== sa.project_id) throw badRequest("validation", "The two files are from different Firebase projects");
  const k = { projectId: sa.project_id, clientEmail: sa.client_email, privateKey: sa.private_key };
  await check(k);
  await db.run(
    `INSERT INTO push_settings (project_id, client_email, private_key, app_id, api_key, sender_id) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (id) DO UPDATE SET project_id=$1, client_email=$2, private_key=$3, app_id=$4, api_key=$5, sender_id=$6, updated_at=now()`,
    [k.projectId, k.clientEmail, k.privateKey, String(appId), String(apiKey), String(senderId)]);
}
/** Asks Firebase to check a message without sending it. */
async function check(k: Keys) {
  let r;
  try { r = await post(k, { validate_only: true, message: { topic: "setup-check", notification: { title: "Test", body: "Test" } } }); }
  catch (e: any) { throw badRequest("push_failed", `Firebase did not accept the private key. Generate a new one and try again. (${String(e?.message ?? e).slice(0, 200)})`); }
  if (r.status >= 300) throw badRequest("push_failed", r.status === 403
    ? "The key works, but messaging is off. In Google Cloud turn on \"Firebase Cloud Messaging API\" for this project, wait a few minutes and try again."
    : `Firebase answered ${r.status}: ${r.text.slice(0, 200)}`);
}
export async function testPush(phone: string) {
  const k = await settingsRow();
  if (!k) throw badRequest("push_not_ready", "Save the Firebase files first");
  const user = await db.one("SELECT id FROM users WHERE phone=$1", [phone]);
  if (!user) throw badRequest("no_user", "No account has this mobile number");
  const r = await deliver(k as unknown as Keys, { userId: user.id, side: "customer", orderId: null, tag: "test", title: "Sukoon Mart", body: "Notifications are working", ring: true });
  if (r.includes("sent")) return;
  throw r.some((x) => x === "retry" || x === "refused") ? new ApiError(502, "push_failed", "Firebase did not accept the message. Look at the server log.")
    : badRequest("no_phone", "This person has no phone registered. Open the newest app on the phone, log in, allow notifications and try again.");
}

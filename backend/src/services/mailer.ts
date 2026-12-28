import nodemailer from "nodemailer";
import { config } from "../config.js";
import { db } from "../db.js";
import { ApiError, badRequest } from "../lib/http.js";

export interface Mail { to: string; subject: string; html: string; text: string }
export interface MailInput { provider: "brevo" | "gmail" | "smtp"; fromEmail: string; smtpHost: string; smtpPort: number; smtpUser: string; secret: string }
type Active = MailInput & { source: "admin" | "server" };

const FROM_NAME = "Sukoon Mart";
const EMAIL = /^[^\s@<>]+@[^\s@<>]+$/;
const env = config.mail;
if ((env.brevoApiKey || env.smtpHost) && !EMAIL.test(env.from)) throw new Error("Set MAIL_FROM to the address emails are sent from, e.g. no-reply@yourshop.com");

/** What the admin saved wins over the server's environment settings. */
async function active(): Promise<Active | null> {
  const row = await db.one("SELECT provider, from_email, smtp_host, smtp_port, smtp_user, secret FROM mail_settings WHERE id=1");
  if (row) return { ...(row as MailInput), source: "admin" };
  const base = { fromEmail: env.from, smtpHost: env.smtpHost, smtpPort: env.smtpPort, smtpUser: env.smtpUser, source: "server" as const };
  if (env.brevoApiKey) return { ...base, provider: "brevo", secret: env.brevoApiKey };
  if (env.smtpHost) return { ...base, provider: "smtp", secret: env.smtpPass };
  return null;
}

/** Any SMTP server: Gmail, Zoho, your hosting company, ... */
const smtpTransport = (c: MailInput) => nodemailer.createTransport({
    host: c.smtpHost, port: c.smtpPort, secure: c.smtpPort === 465,
    requireTLS: config.isProd && c.smtpPort !== 465, // never send the password or a code unencrypted
    auth: c.smtpUser ? { user: c.smtpUser, pass: c.secret } : undefined,
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 20_000,
  });
async function smtp(c: MailInput, m: Mail) {
  await smtpTransport(c).sendMail({ from: { name: FROM_NAME, address: c.fromEmail }, ...m });
}

/** Brevo over HTTPS, for hosts that block SMTP ports (Render's free plan does). */
async function brevo(c: MailInput, m: Mail) {
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST", signal: AbortSignal.timeout(20_000),
    headers: { "api-key": c.secret, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ sender: { name: FROM_NAME, email: c.fromEmail }, to: [{ email: m.to }], subject: m.subject, htmlContent: m.html, textContent: m.text }),
  });
  if (!r.ok) throw new Error(`Brevo answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
}

const brevoGet = (c: MailInput, path: string) =>
  fetch(`https://api.brevo.com/v3/${path}`, { signal: AbortSignal.timeout(15_000), headers: { "api-key": c.secret, accept: "application/json" } });

/** Logs in to the mail server without sending anything. Throws if that fails. */
async function connect(c: MailInput) {
  if (c.provider !== "brevo") { await smtpTransport(c).verify(); return; }
  const account = await brevoGet(c, "account");
  if (!account.ok) throw new Error(`Brevo answered ${account.status}: ${(await account.text()).slice(0, 300)}`);
  // A correct key still can't send from an address Brevo hasn't verified. If Brevo won't tell us, don't guess.
  const [s, d] = await Promise.all([brevoGet(c, "senders"), brevoGet(c, "senders/domains")]);
  if (!s.ok || !d.ok) return;
  const { senders = [] } = (await s.json()) as any, { domains = [] } = (await d.json()) as any;
  const from = c.fromEmail.toLowerCase();
  if (!senders.some((x: any) => x.active && String(x.email).toLowerCase() === from) && !domains.some((x: any) => x.authenticated && String(x.domain_name).toLowerCase() === from.split("@")[1]))
    throw badRequest("sender_not_verified", `The API key works, but ${c.fromEmail} is not a verified sender in Brevo. Add and verify it in Brevo under Senders.`);
}

export async function sendMail(m: Mail): Promise<void> {
  const c = await active();
  if (c) return c.provider === "brevo" ? brevo(c, m) : smtp(c, m);
  if (config.isProd) throw new Error("Email is not set up: open Email in the admin panel");
  console.log(`[mail] to ${m.to}: ${m.subject}\n${m.text}\n`);
}

/** Without a mail server, a development server lets the app show the code itself. A live server refuses instead. */
export async function revealsCode(): Promise<boolean> {
  if (await active()) return false;
  if (config.isProd) throw new ApiError(503, "mail_not_ready", "Emails are not set up yet, so we can't send codes. Please try again later.");
  return true;
}

/* ---------- admin panel ---------- */
/** Never includes the password or key, only whether there is one. */
export async function mailStatus() {
  const c = await active();
  if (!c) return { configured: false, source: null };
  const { secret, ...rest } = c;
  const row = c.source === "admin" ? await db.one("SELECT connected_at FROM mail_settings WHERE id=1") : undefined;
  return { configured: true, ...rest, hasSecret: !!secret, connected: !!row?.connectedAt };
}

/** Fills in what each provider implies, and the saved password when the field was left empty. */
async function complete(b: MailInput): Promise<MailInput> {
  const c: MailInput = b.provider === "gmail"
    ? { ...b, smtpHost: "smtp.gmail.com", smtpPort: 587, smtpUser: b.fromEmail, secret: b.secret.replace(/\s/g, "") } // Google shows app passwords with spaces
    : b.provider === "brevo" ? { ...b, smtpHost: "", smtpPort: 587, smtpUser: "", secret: b.secret.trim() } : b;
  if (c.provider === "smtp" && !c.smtpHost) throw badRequest("validation", "Enter the SMTP server");
  if (!c.secret) {
    // The saved password may only be reused with the server and login it belongs to.
    const old = await active();
    if (old?.source === "admin" && old.provider === c.provider && old.smtpHost === c.smtpHost && old.smtpPort === c.smtpPort && old.smtpUser === c.smtpUser) c.secret = old.secret;
    else if (c.provider !== "smtp" || c.smtpUser) throw badRequest("validation", c.provider === "brevo" ? "Enter the Brevo API key" : "Enter the password");
  }
  return c;
}

/** Checks settings that may not be saved yet. */
export async function testConnection(b: MailInput) {
  const c = await complete(b);
  try { await connect(c); } catch (e) { throw e instanceof ApiError ? e : badRequest("mail_failed", mailProblem(e, "Not connected.")); }
}

/** Saves even if the check fails (the server may just be down), but reports it. */
export async function saveMailSettings(b: MailInput): Promise<{ problem: string | null }> {
  const c = await complete(b);
  const problem = await connect(c).then(() => null, (e) => (e instanceof ApiError ? e.message : mailProblem(e, "Not connected.")));
  await db.run(
    `INSERT INTO mail_settings (provider, from_email, smtp_host, smtp_port, smtp_user, secret, connected_at) VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $7 THEN now() END)
     ON CONFLICT (id) DO UPDATE SET provider=$1, from_email=$2, smtp_host=$3, smtp_port=$4, smtp_user=$5, secret=$6, connected_at=excluded.connected_at, updated_at=now()`,
    [c.provider, c.fromEmail, c.smtpHost, c.smtpPort, c.smtpUser, c.secret, problem === null]);
  return { problem };
}

/** Turns the usual setup mistakes into advice. */
export function mailProblem(e: any, otherwise = "The email was not sent."): string {
  const detail = String(e?.message ?? e).slice(0, 250);
  if (e?.code === "EAUTH") return `The mail server refused the login. For Gmail use an app password, not your normal password. (${detail})`;
  if (["ETIMEDOUT", "ECONNECTION", "ESOCKET", "ECONNREFUSED", "EDNS"].includes(e?.code)) return `Could not reach the mail server. Render's free plan blocks Gmail and other SMTP servers: use Brevo there. (${detail})`;
  if (/Brevo answered 401/.test(detail)) return `Brevo did not accept the API key, or it blocks this server's IP address (Brevo > Security > Authorised IPs). (${detail})`;
  return `${otherwise} ${detail}`;
}

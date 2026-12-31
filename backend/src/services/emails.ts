import { config } from "../config.js";
import type { Row } from "../db.js";
import type { Mail } from "./mailer.js";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const FONT = "font-family:Arial,Helvetica,sans-serif;";
const p = (html: string, style = "") => `<p style="${FONT}margin:0 0 16px;font-size:16px;line-height:1.5;color:#1c2419;${style}">${html}</p>`;

/** Tables and inline styles, because email apps ignore most modern CSS. */
function layout(preview: string, body: string): string {
  const logo = config.publicUrl.startsWith("https://")
    ? `<img src="${esc(config.publicUrl)}/logo.png" width="130" alt="Sukoon Mart" style="display:block;margin:0 auto;border:0;${FONT}font-size:24px;font-weight:bold;color:#1f7a0c">`
    : `<div style="${FONT}font-size:26px;font-weight:bold;color:#14234b">Sukoon <span style="color:#1f7a0c">Mart</span></div>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sukoon Mart</title></head>
<body style="margin:0;padding:0;background:#f6f9f4"><div style="display:none;max-height:0;overflow:hidden">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f9f4"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dfe6da;border-radius:16px">
<tr><td align="center" style="padding:28px 28px 12px">${logo}</td></tr>
<tr><td style="padding:12px 28px 20px">${body}</td></tr></table>
<p style="${FONT}font-size:13px;color:#5d6a57;margin:16px 0 0">Sukoon Mart: groceries in minutes</p>
</td></tr></table></body></html>`;
}

const CODE_TEXT = {
  signup: ["is your Sukoon Mart code", "Use this code to finish creating your Sukoon Mart account.", ""],
  reset: ["is your password reset code", "Use this code to set a new password for your Sukoon Mart account.", " Your password stays the same."],
  delete: ["is your code to delete your account", "Use this code to delete your Sukoon Mart account for ever.", " Your account stays as it is."],
} as const;
export function codeEmail(to: string, purpose: keyof typeof CODE_TEXT, code: string, minutes: number): Mail {
  const [subject, line, stays] = CODE_TEXT[purpose];
  const ignore = `If you didn't ask for this, you can ignore this email.${stays}`;
  const valid = `It works for ${minutes} minutes. Never share it with anyone, including people who say they are from Sukoon Mart.`;
  return {
    to, subject: `${code} ${subject}`,
    text: `${line}\n\n${code}\n\n${valid}\n\n${ignore}`,
    html: layout(line, p(line) + `<div style="${FONT}margin:0 0 16px;padding:18px;background:#e9f6e1;border-radius:12px;text-align:center;font-size:34px;font-weight:bold;letter-spacing:8px;color:#175c09">${code}</div>` + p(valid) + p(ignore, "font-size:14px;color:#5d6a57;")),
  };
}

export function deletedEmail(to: string): Mail {
  const line = "Your Sukoon Mart account has been deleted, as you asked. We only keep the bills and payment records that tax law requires.", other = "If this was not you, please contact support straight away.";
  return { to, subject: "Your Sukoon Mart account was deleted", text: `${line}\n\n${other}`, html: layout(line, p(line) + p(other)) };
}

export function testEmail(to: string): Mail {
  const line = "Your email setup works. Sukoon Mart can now send login codes and welcome emails.";
  return { to, subject: "Sukoon Mart: test email", text: line, html: layout(line, p(line)) };
}

/** Something waits for the owner of Sukoon Mart. */
export function alertEmail(to: string, title: string, body: string): Mail {
  const where = `${config.publicUrl}/admin/`;
  return { to, subject: `Sukoon Mart: ${title}`, text: `${body}\n\n${where}`, html: layout(body, p(`<b>${esc(title)}</b>`) + p(esc(body)) + p(`<a href="${esc(where)}" style="color:#1f7a0c">Open the admin panel</a>`)) };
}
export function shopStatusEmail(to: string, title: string, body: string): Mail {
  return { to, subject: title, text: body, html: layout(body, p(`<b>${esc(title)}</b>`) + p(esc(body))) };
}

export function welcomeEmail(user: Row, seller: boolean, settings: Row): Mail {
  const pay = [settings.codEnabled && "cash on delivery", settings.upiEnabled && settings.upiId && "UPI"].filter(Boolean).join(" or ");
  const steps: [string, string][] = seller ? [
    ["Register your shop", "Open the app, choose Vendor on the login page and fill in your shop details."],
    ["Wait for approval", "We check the details and approve your shop. The app shows you when it is done."],
    ["Add your products", "Add a photo, price and stock for each item you sell."],
    ["Start selling", "New orders appear in the Orders tab. Accept, pack and deliver them from there."],
  ] : [
    ["Set your location", "Enter your pincode to see the shops that deliver to you."],
    ["Fill your cart", "Search or browse by category, then tap ADD."],
    ["Add your address and pay", pay ? `Choose your delivery address and pay by ${pay}.` : "Choose your delivery address and how you want to pay."],
    ["Follow your order", "See every step in the Orders tab until it reaches your door."],
  ];
  const intro = seller ? "Your account is ready. Here is how to start selling on Sukoon Mart:" : "Your account is ready. Here is how to place your first order:";
  const help = settings.supportPhone ? `Need help? Call us on +91 ${settings.supportPhone}.` : "";
  const cell = `${FONT}font-size:15px;line-height:1.45;color:#1c2419;`;
  const rows = steps.map(([t, d], i) => `<tr><td width="44" valign="top" style="padding:0 0 16px"><div style="${FONT}width:30px;height:30px;line-height:30px;border-radius:15px;background:#1f7a0c;color:#ffffff;text-align:center;font-weight:bold">${i + 1}</div></td>
<td valign="top" style="padding:0 0 16px;${cell}"><b>${t}</b><br><span style="color:#5d6a57">${esc(d)}</span></td></tr>`).join("");
  const detail = (k: string, v: string) => `<tr><td style="padding:4px 0;${cell}color:#5d6a57">${k}</td><td align="right" style="padding:4px 0;${cell}"><b>${esc(v)}</b></td></tr>`;
  const details: [string, string][] = [["Name", user.name], ["Mobile", `+91 ${user.phone}`], ["Email", user.email]];
  return {
    to: user.email, subject: seller ? "Welcome to Sukoon Mart: set up your shop" : "Welcome to Sukoon Mart: you're ready to order",
    text: [`Welcome, ${user.name}!`, intro, steps.map(([t, d], i) => `${i + 1}. ${t}: ${d}`).join("\n"),
      `Your account\n${details.map(([k, v]) => `${k}: ${v}`).join("\n")}`, "Log in with your mobile number or email and your password.", help].filter(Boolean).join("\n\n"),
    html: layout(intro, `<h1 style="${FONT}margin:0 0 12px;font-size:24px;color:#175c09">Welcome, ${esc(user.name)}!</h1>` + p(intro)
      + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>`
      + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fff0e0;border-radius:12px;margin:4px 0 18px"><tr><td style="padding:14px 18px">
<div style="${cell}font-weight:bold;padding-bottom:4px">Your account</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${details.map(([k, v]) => detail(k, v)).join("")}</table></td></tr></table>`
      + p("Log in with your mobile number or email and your password.") + (help ? p(esc(help)) : "")),
  };
}

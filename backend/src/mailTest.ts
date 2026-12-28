// npm run mail:test -- you@example.com : sends one sample code email with the current settings (admin panel or .env).
import { pool } from "./db.js";
import { codeEmail } from "./services/emails.js";
import { mailStatus, sendMail } from "./services/mailer.js";

const to = process.argv[2];
if (!to) throw new Error("Usage: npm run mail:test -- you@example.com");
await sendMail(codeEmail(to, "signup", "123456", 10));
console.log(!(await mailStatus()).configured ? "Email is not set up, so the email was only printed here." : `Sent to ${to}. Check the inbox and the spam folder.`);
await pool.end();

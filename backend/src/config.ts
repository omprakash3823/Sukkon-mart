import path from "node:path";
import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");

const env = process.env;
export const config = {
  isProd: env.NODE_ENV === "production",
  port: Number(env.PORT ?? 4321),
  host: env.HOST ?? "0.0.0.0",
  databaseUrl: env.DATABASE_URL ?? "postgres://sukoon:sukoon@127.0.0.1:5544/sukoon",
  uploadDir: path.resolve(env.UPLOAD_DIR ?? "./uploads"),
  adminUsername: env.ADMIN_USERNAME ?? "admin",
  adminPassword: env.ADMIN_PASSWORD ?? "",
  ownerPhone: env.OWNER_PHONE ?? "",
  ownerEmail: (env.OWNER_EMAIL ?? "").trim().toLowerCase(),
  /** The server's public address, for the logo in emails. Render sets its own. */
  publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || "").replace(/\/+$/, ""),
  mail: {
    from: (env.MAIL_FROM ?? "").trim(),
    brevoApiKey: env.BREVO_API_KEY ?? "",
    smtpHost: env.SMTP_HOST ?? "",
    smtpPort: Number(env.SMTP_PORT || 587),
    smtpUser: env.SMTP_USER ?? "",
    smtpPass: env.SMTP_PASS ?? "",
  },
  trustProxy: Number(env.TRUST_PROXY ?? 0),
};

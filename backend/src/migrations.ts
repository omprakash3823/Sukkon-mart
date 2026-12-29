import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { db, tx } from "./db.js";
import { hashPassword, setLoginEmail } from "./services/auth.js";
import { importDiskImages } from "./services/storage.js";

/** Applies migrations/NNN_*.sql once each, in order, then makes sure the first admin and your store exist. */
export async function runMigrations() {
  const dir = path.resolve("migrations");
  await tx(async (t) => {
    await t.run("SELECT pg_advisory_xact_lock(727274)");
    await t.run("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
    const done = new Set((await t.many("SELECT name FROM schema_migrations")).map((r) => r.name));
    for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(name)) continue;
      await t.run(readFileSync(path.join(dir, name), "utf8"));
      await t.run("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
      console.log("applied", name);
    }
  });
  await importDiskImages();
  await bootstrap();
}

async function bootstrap() {
  if (!(await db.one("SELECT 1 FROM admins"))) {
    if (config.adminPassword.length < 8 || (config.isProd && config.adminPassword === "change-me-now"))
      throw new Error("Set ADMIN_PASSWORD in .env (at least 8 characters, not the example value in production)");
    await db.run("INSERT INTO admins (username, password_hash, role) VALUES ($1,$2,'owner')", [config.adminUsername, hashPassword(config.adminPassword)]);
    console.log(`created admin "${config.adminUsername}"`);
  }
  if (!(await db.one("SELECT 1 FROM vendors WHERE is_platform_store"))) {
    if (!/^[6-9]\d{9}$/.test(config.ownerPhone)) throw new Error("Set OWNER_PHONE in .env to your 10-digit mobile number");
    const user = await db.one("INSERT INTO users (phone) VALUES ($1) ON CONFLICT (phone) DO UPDATE SET phone=excluded.phone RETURNING id", [config.ownerPhone]);
    // Your own store: approved from day one, 0% commission (all of its sales are already yours).
    await db.run(
      `INSERT INTO vendors (owner_user_id, store_name, owner_name, address, pincode, status, commission_bps, is_platform_store)
       VALUES ($1,'Sukoon Mart Store','Owner','Set your store address in the admin panel','110001','approved',0,true)`, [user!.id]);
    console.log("created your store");
  }
  if (config.ownerEmail) { // only fills a gap; later changes are made in the admin panel
    const owner = await db.one("SELECT u.id FROM users u JOIN vendors v ON v.owner_user_id=u.id WHERE v.is_platform_store AND u.email_verified_at IS NULL");
    if (owner) {
      // Must not stop the server, e.g. when the owner already shops with this email.
      const ok = await setLoginEmail(owner.id, config.ownerEmail).catch(() => 0);
      if (!ok) console.error("OWNER_EMAIL was not added: another account already uses it");
      else console.log("added OWNER_EMAIL to your store's login: use Forgot password in the app to set a password");
    }
  }
}

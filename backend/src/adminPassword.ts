// For an owner who forgot the password: npm run admin:password -- username
// Uses DATABASE_URL, so it only works for someone who can already reach the database.
import { randomBytes } from "node:crypto";
import { db, pool } from "./db.js";
import { hashPassword } from "./services/auth.js";

const name = process.argv[2] ?? "", password = randomBytes(9).toString("base64url");
const row = await db.one("UPDATE admins SET password_hash=$2, must_change_password=true, is_active=true WHERE lower(username)=lower($1) RETURNING id, username", [name, hashPassword(password)]);
if (row) {
  await db.run("DELETE FROM sessions WHERE admin_id=$1", [row.id]);
  await db.run("INSERT INTO admin_log (admin_id, action) VALUES ($1,'RESET on the server')", [row.id]);
  console.log(`New password for ${row.username}: ${password}\nYou will be asked to choose your own after logging in.`);
} else {
  console.log(`No login "${name}". Existing logins: ${(await db.many("SELECT username FROM admins ORDER BY id")).map((a) => a.username).join(", ")}`);
  process.exitCode = 1;
}
await pool.end();

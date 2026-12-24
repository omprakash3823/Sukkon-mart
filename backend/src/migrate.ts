import { pool } from "./db.js";
import { runMigrations } from "./migrations.js";
await runMigrations();
console.log("database is up to date");
await pool.end();

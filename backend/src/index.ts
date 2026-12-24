import { createApp } from "./app.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { runMigrations } from "./migrations.js";
import { expireUnpaid } from "./services/orders.js";

await runMigrations();
const server = createApp().listen(config.port, config.host, (error?: Error) => {
  if (error) throw error; // e.g. the port is already in use
  console.log(`Sukoon Mart API on http://localhost:${config.port}  |  admin panel: http://localhost:${config.port}/admin/`);
});

const timer = setInterval(() => expireUnpaid().catch((e) => console.error("expireUnpaid", e)), 60_000);
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.once(sig, () => { clearInterval(timer); server.close(() => pool.end()); });

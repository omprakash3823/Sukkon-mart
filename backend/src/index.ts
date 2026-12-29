import { createApp } from "./app.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { runMigrations } from "./migrations.js";
import { billCommission } from "./services/invoices.js";
import { expireUnpaid } from "./services/orders.js";
import { chargeRanges } from "./services/range.js";

await runMigrations();
const server = createApp().listen(config.port, config.host, (error?: Error) => {
  if (error) throw error; // e.g. the port is already in use
  console.log(`Sukoon Mart API on http://localhost:${config.port}  |  admin panel: http://localhost:${config.port}/admin/`);
});

const timer = setInterval(() => expireUnpaid().catch((e) => console.error("expireUnpaid", e)), 60_000);
// Runs at start too, because a free server may have slept through the 1st of the month.
const bill = async () => {
  await chargeRanges().catch((e) => console.error("chargeRanges", e));
  await billCommission().catch((e) => console.error("billCommission", e));
};
void bill();
const hourly = setInterval(bill, 3_600_000);
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.once(sig, () => { clearInterval(timer); clearInterval(hourly); server.close(() => pool.end()); });

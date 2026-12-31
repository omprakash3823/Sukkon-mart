import { createApp } from "./app.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { runMigrations } from "./migrations.js";
import { finishDeletions } from "./services/account.js";
import { cleanCrashes } from "./services/crashes.js";
import { sweepLinks } from "./services/gateway.js";
import { billCommission } from "./services/invoices.js";
import { chaseShops, expireUnpaid } from "./services/orders.js";
import { offerAround } from "./services/offers.js";
import { cleanPhoneCodes } from "./services/phone.js";
import { cleanPush, flushPush } from "./services/push.js";
import { chargeRanges } from "./services/range.js";

await runMigrations();
const server = createApp().listen(config.port, config.host, (error?: Error) => {
  if (error) throw error; // e.g. the port is already in use
  console.log(`Sukoon Mart API on http://localhost:${config.port}  |  admin panel: http://localhost:${config.port}/admin/`);
});

const timer = setInterval(async () => {
  await sweepLinks().catch((e) => console.error("sweepLinks", e)); // first, so that an order paid at the last moment is not cancelled
  await expireUnpaid().catch((e) => console.error("expireUnpaid", e));
  await chaseShops().catch((e) => console.error("chaseShops", e));
  await offerAround(); // orders for later, and people who came near
  await flushPush(); // tries again what Firebase did not take
}, 60_000);
// Runs at start too, because a free server may have slept through the 1st of the month.
const bill = async () => {
  await chargeRanges().catch((e) => console.error("chargeRanges", e));
  await billCommission().catch((e) => console.error("billCommission", e));
  await finishDeletions().catch((e) => console.error("finishDeletions", e));
  await cleanPhoneCodes().catch((e) => console.error("cleanPhoneCodes", e));
  await cleanCrashes().catch((e) => console.error("cleanCrashes", e));
  await cleanPush().catch((e) => console.error("cleanPush", e));
};
void bill();
const hourly = setInterval(bill, 3_600_000);
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.once(sig, () => { clearInterval(timer); clearInterval(hourly); server.close(() => pool.end()); });

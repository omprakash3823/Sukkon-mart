import path from "node:path";
import express from "express";
import helmet from "helmet";
import { config } from "./config.js";
import { db } from "./db.js";
import { errorHandler, notFound } from "./lib/http.js";
import { admin } from "./routes/admin.js";
import { customer } from "./routes/customer.js";
import { vendor } from "./routes/vendor.js";
import { fileForLink } from "./services/invoices.js";
import { legalPage, PAGES } from "./services/legal.js";
import { sendImage } from "./services/storage.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", config.trustProxy);
  app.use(helmet({
    contentSecurityPolicy: { directives: { "img-src": ["'self'", "data:", "blob:", "https://tile.openstreetmap.org"], "upgrade-insecure-requests": config.isProd ? [] : null } },
    strictTransportSecurity: config.isProd,
  }));
  app.use("/api/v1/payments/razorpay", express.raw({ type: () => true, limit: "200kb" })); // the signature is made over the exact bytes
  app.use(express.json({ limit: "200kb" }));
  app.get("/health", async (_req, res) => { await db.one("SELECT 1"); res.json({ ok: true }); });

  app.get("/uploads/:name", (req, res) => sendImage(res, req.params.name, true));
  app.get("/invoices/:token/:name", async (req, res) => { // the token is the permission; the name is only for the saved file
    const { type, body } = await fileForLink(req.params.token);
    res.set({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex", "Content-Disposition": type === "pdf" ? "inline" : "attachment" }).type(type).send(body);
  });
  app.get("/logo.png", (_req, res) => { // shown inside emails, so other sites may load it
    res.set("Cross-Origin-Resource-Policy", "cross-origin").sendFile(path.resolve("public/admin/logo.png"), { maxAge: "7d" });
  });
  app.use("/seed", express.static(path.resolve("seed-images"), { index: false }));
  app.use("/site", express.static(path.resolve("public/site"), { index: false }));
  app.get("/delete-account", (_req, res) => res.sendFile(path.resolve("public/site/delete-account.html"))); // Google Play links here
  app.get("/paid", (_req, res) => res.sendFile(path.resolve("public/site/paid.html"))); // where Razorpay sends the customer after paying
  for (const key of Object.keys(PAGES)) app.get(`/${key}`, async (_req, res) => { res.type("html").send(await legalPage(key)); });
  app.use("/admin", express.static(path.resolve("public/admin")));
  app.use("/shop", express.static(path.resolve("public/shop"), { index: false }));
  app.get("/sw.js", (_req, res) => res.set("Cache-Control", "no-cache").sendFile(path.resolve("public/shop/sw.js"))); // it may only look after what is below its own address
  app.get("/", (_req, res) => res.sendFile(path.resolve("public/shop/index.html"))); // the customer website; it opens its pages itself

  app.use("/api/v1/admin", admin);
  app.use("/api/v1/vendor", vendor);
  app.use("/api/v1", customer);
  app.use(() => { throw notFound("Page"); });
  app.use(errorHandler);
  return app;
}

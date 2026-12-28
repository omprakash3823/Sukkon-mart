import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { SMTPServer } from "smtp-server";

// Real emails over SMTP to a local mail server: what customers and vendors receive.
const base = process.env.TEST_DATABASE_SERVER ?? "postgres://sukoon:sukoon@127.0.0.1:5544";
const inbox: { to: string; raw: string }[] = [];
const smtp = new SMTPServer({
  authOptional: true, disableReverseLookup: true, disabledCommands: ["STARTTLS"], allowInsecureAuth: true,
  onAuth: (a, _s, cb) => (a.username === "user" && a.password === "secret" ? cb(null, { user: "user" }) : cb(new Error("bad login"))),
  onData(stream, session, cb) {
    const parts: Buffer[] = [];
    stream.on("data", (c) => parts.push(c)).on("end", () => {
      const to = session.envelope.rcptTo[0]!.address;
      if (to.startsWith("bounce")) return cb(new Error("mailbox unavailable"));
      inbox.push({ to, raw: Buffer.concat(parts).toString() }); cb();
    });
  },
});
let server: Server, url: string, pool: pg.Pool;

async function post(path: string, body: unknown, token = "") {
  const r = await fetch(url + path, { method: "POST", headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
}
async function mailTo(to: string, subject: RegExp) {
  for (let i = 0; i < 100; i++) {
    const at = inbox.findIndex((m) => m.to === to && subject.test(m.raw));
    if (at >= 0) return inbox.splice(at, 1)[0]!.raw;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`no email to ${to} matching ${subject}`);
}
const codeIn = (raw: string) => /^Subject: (\d{6}) is your/m.exec(raw)![1]!;

before(async () => {
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  Object.assign(process.env, {
    NODE_ENV: "test", DATABASE_URL: `${base}/sukoon_test_mail`, UPLOAD_DIR: "./uploads/test", ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "test-password", OWNER_PHONE: "9000000001",
    BREVO_API_KEY: "", SMTP_HOST: "127.0.0.1", SMTP_PORT: String((smtp.server.address() as AddressInfo).port), SMTP_USER: "user", SMTP_PASS: "secret", MAIL_FROM: "shop@example.com", PUBLIC_URL: "https://shop.example.com",
  });
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  await c.query("DROP DATABASE IF EXISTS sukoon_test_mail WITH (FORCE)");
  await c.query("CREATE DATABASE sukoon_test_mail");
  await c.end();
  pool = (await import("../src/db.js")).pool;
  await (await import("../src/migrations.js")).runMigrations();
  server = (await import("../src/app.js")).createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
after(async () => { server.close(); smtp.close(); await pool.end(); });

test("sign up, welcome, forgot password", async () => {
  const me = { name: "Asha <b>", phone: "9111111111", email: "Asha@Example.com", password: "first-password" };
  const asked = await post("/auth/signup/code", me);
  assert.deepEqual(asked.body, { ok: true }, "the code is only in the email");
  const made = await post("/auth/signup", { ...me, code: codeIn(await mailTo("asha@example.com", /is your Sukoon Mart code/)) });
  assert.equal(made.status, 201);
  const welcome = await mailTo("asha@example.com", /ready to order/);
  assert.match(welcome, /From: Sukoon Mart <shop@example.com>/);
  assert.match(welcome, /Asha &#60;b&#62;/, "names are escaped in the HTML");

  assert.equal((await post("/auth/login", { login: "9111111111", password: "nope" })).status, 400);
  assert.equal((await post("/auth/login", { login: "ASHA@example.com", password: "first-password" })).status, 200);

  await post("/auth/password/code", { email: "asha@example.com" });
  const reset = { email: "asha@example.com", password: "second-password", code: codeIn(await mailTo("asha@example.com", /password reset code/)) };
  assert.equal((await post("/auth/password", reset)).status, 200);
  assert.equal((await post("/auth/password", reset)).status, 400, "codes are single use");
  assert.equal((await post("/auth/login", { login: "9111111111", password: "first-password" })).status, 400);
  assert.equal((await post("/auth/login", { login: "9111111111", password: "second-password" })).status, 200);
  const old = await fetch(`${url}/me`, { headers: { authorization: `Bearer ${made.body.token}` } });
  assert.equal(old.status, 401, "a reset signs out other phones");
});

test("vendors get their own welcome; unknown emails get nothing; failures are reported", async () => {
  const shop = { name: "Ravi", phone: "9222222222", email: "ravi@example.com", password: "vendor-pass", seller: true };
  await post("/auth/signup/code", shop);
  await post("/auth/signup", { ...shop, code: codeIn(await mailTo("ravi@example.com", /is your Sukoon Mart code/)) });
  await mailTo("ravi@example.com", /set up your shop/);

  assert.deepEqual((await post("/auth/password/code", { email: "nobody@example.com" })).body, { ok: true }, "does not reveal who has an account");
  const failed = await post("/auth/signup/code", { ...shop, phone: "9333333333", email: "bounce@example.com" });
  assert.equal(failed.body.error.code, "mail_failed");
  assert.ok(!inbox.some((m) => m.to === "nobody@example.com"));
});

test("admin panel: saves mail settings, hides the password, sends a test", async () => {
  const token = (await post("/admin/login", { username: "admin", password: "test-password" })).body.token;
  const req = async (method: string, body?: unknown, auth = token) => {
    const r = await fetch(`${url}/admin/mail`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${auth}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() as any };
  };
  assert.equal((await req("GET", undefined, "x")).status, 401);
  assert.equal((await req("GET")).body.source, "server");
  const mine = { provider: "smtp", fromEmail: "new@example.com", smtpHost: "127.0.0.1", smtpPort: Number(process.env.SMTP_PORT), smtpUser: "user", secret: "wrong" };
  assert.equal((await req("PUT", { ...mine, secret: "" })).status, 400, "the server's own password is not reused");
  const connect = (b: unknown) => post("/admin/mail/connect", b, token);
  assert.match((await connect(mine)).body.error.message, /refused the login/);
  assert.deepEqual((await connect({ ...mine, secret: "secret" })).body, { connected: true });
  assert.equal((await req("GET")).body.source, "server", "testing does not save");
  const bad = (await req("PUT", mine)).body;
  assert.equal(bad.connected, false);
  assert.match(bad.problem, /refused the login/);
  assert.match((await post("/admin/mail/test", { to: "me@example.com" }, token)).body.error.message, /refused the login/);
  const saved = await req("PUT", { ...mine, secret: "secret" });
  assert.equal(saved.body.hasSecret, true);
  assert.deepEqual([saved.body.connected, saved.body.problem], [true, null]);
  assert.equal((await connect({ ...mine, secret: "" })).status, 200, "tests with the saved password");
  assert.equal((await connect({ ...mine, secret: "", smtpHost: "evil.example.com" })).status, 400);
  assert.ok(!("secret" in saved.body));
  assert.equal((await req("PUT", { ...mine, secret: "", fromEmail: "shop2@example.com" })).status, 200, "empty keeps the password");
  assert.equal((await req("PUT", { ...mine, secret: "", smtpHost: "evil.example.com" })).status, 400, "but never for another server");
  assert.equal((await post("/admin/mail/test", { to: "me@example.com" }, token)).status, 200);
  assert.match(await mailTo("me@example.com", /test email/), /From: Sukoon Mart <shop2@example.com>/);
});

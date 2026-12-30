import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "../db.js";
import { f } from "../lib/http.js";

export const crashBody = z.object({ app: z.enum(["customer", "admin"]), version: z.number().int().min(1).max(1_000_000), device: f.optText(80), android: f.optText(20), trace: z.string().min(1).max(16_000) });
/** Error texts can quote what someone typed. Emails, long numbers and quoted server answers are taken out. */
const clean = (s: string) => s.replace(/JSON input:[^\n]*/g, "JSON input: …").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "<email>").replace(/\d{6,}/g, "<number>");
const MAX_ROWS = 500;

/** Anyone can send these, so a flood must not fill the database: equal ones are counted, and new ones stop at a limit. */
export async function saveCrash(b: z.infer<typeof crashBody>) {
  const trace = clean(b.trace).slice(0, 12_000), title = trace.split("\n")[0]!.slice(0, 200);
  const places = trace.split("\n").filter((l) => /^\s*at /.test(l)).slice(0, 8).join("\n"); // where it happened, not the text, says whether it is the same crash
  const fingerprint = createHash("sha256").update(`${title.split(":")[0]}\n${places}`).digest("hex").slice(0, 16);
  await db.run(
    `INSERT INTO crashes (fingerprint, app, version, title, trace, device, android)
     SELECT $1::text,$2::text,$3::int,$4::text,$5::text,$6::text,$7::text WHERE (SELECT count(*) FROM crashes) < ${MAX_ROWS} OR EXISTS (SELECT 1 FROM crashes WHERE fingerprint=$1 AND app=$2 AND version=$3)
     ON CONFLICT (fingerprint, app, version) DO UPDATE SET count=crashes.count+1, last_at=now()`, [fingerprint, b.app, b.version, title, trace, b.device, b.android]);
}
export const crashList = (limit: number, offset: number) => db.many("SELECT * FROM crashes ORDER BY last_at DESC, fingerprint LIMIT $1 OFFSET $2", [limit, offset]);
export const forgetCrash = (fingerprint: string) => db.run("DELETE FROM crashes WHERE fingerprint=$1", [fingerprint]);
export const cleanCrashes = () => db.run("DELETE FROM crashes WHERE last_at < now() - interval '90 days'");

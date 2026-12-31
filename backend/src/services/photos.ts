import { createHash } from "node:crypto";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { db, tx } from "../db.js";
import { ApiError, badRequest } from "../lib/http.js";
import { flushPush, notify } from "./push.js";
import { saveBytes } from "./storage.js";

/** Photos of products from an Excel file: pictures in the file itself, or links that the server downloads. */

const MAX = 5 * 1024 * 1024, WAIT = 15_000, AT_ONCE = 4;

/* ---------- a shop chooses the link, so it must not lead into our own network ---------- */
const inside = new BlockList(), internet = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) inside.addSubnet(net, bits, "ipv4");
internet.addSubnet("2000::", 3, "ipv6");
inside.addSubnet("2001::", 32, "ipv6"); inside.addSubnet("2002::", 16, "ipv6"); // these can carry an IPv4 address
/** An object, so that a test can use a server on this computer. */
export const guard = { isPublic: (ip: string) => isIP(ip) === 4 ? !inside.check(ip, "ipv4") : isIP(ip) === 6 && internet.check(ip, "ipv6") && !inside.check(ip, "ipv6"), ports: ["", "80", "443"] };
const refused = () => badRequest("photo_link", "This photo link can't be used");
/** Checks the very address that is then connected to, so a name cannot change its address in between. */
const lookup: LookupFunction = (host, options, done) => dns.lookup(host, { ...options, all: true }, (e, all) => {
  const good = e ? [] : all.filter((a) => guard.isPublic(a.address));
  if (!good[0]) return done(e ?? refused(), "", 4);
  if (options.all) done(null, good); else done(null, good[0].address, good[0].family);
});

/** A link as people copy it. A shared photo on Google Drive opens a page, so its file is asked for instead. */
export function photoLink(text: string): string | null {
  let url: URL;
  try { url = new URL(text); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || text.length > 2000 || url.username || url.password) return null;
  const id = url.hostname === "drive.google.com" && (/\/file\/d\/([\w-]+)/.exec(url.pathname)?.[1] ?? url.searchParams.get("id"));
  return id ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}` : url.href;
}

function download(link: string, signal: AbortSignal, hops = 4): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const url = new URL(link), host = url.hostname.replace(/^\[|\]$/g, "");
    if (!/^https?:$/.test(url.protocol) || !guard.ports.includes(url.port) || (isIP(host) && !guard.isPublic(host))) return reject(refused());
    const req = (url.protocol === "https:" ? https : http).get(url, { lookup, signal, headers: { "user-agent": "Mozilla/5.0 (compatible; photo import)", accept: "image/jpeg,image/png,image/webp" } }, (res) => {
      const { statusCode = 0, headers } = res;
      if (statusCode >= 300 && statusCode < 400 && headers.location) {
        res.destroy();
        if (!hops) return reject(badRequest("photo_link", "The photo link leads nowhere"));
        let next: string;
        try { next = new URL(headers.location, url).href; } catch { return reject(refused()); }
        return resolve(download(next, signal, hops - 1));
      }
      if (statusCode !== 200) { res.destroy(); return reject(badRequest("photo_link", "The photo link does not work")); }
      const parts: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => { size += c.length; if (size > MAX) { reject(badRequest("photo_size", "The photo is larger than 5 MB")); res.destroy(); } else parts.push(c); });
      res.on("end", () => resolve(Buffer.concat(parts)));
      res.on("error", reject);
    });
    req.on("error", reject);
  });
}

/* ---------- photo -> product ---------- */
export type Photo = { link: string } | { data: Buffer };
export const sourceOf = (p: Photo) => ("link" in p ? p.link : `sha256:${createHash("sha256").update(p.data).digest("hex")}`);
/** Also says whether the picture in the file can be used at all. */
export const assertSize = (data: Buffer) => { if (data.length > MAX) throw badRequest("photo_size", "The photo is larger than 5 MB"); };

export async function addPhoto(productId: number, photo: Photo) {
  const data = "link" in photo ? await download(photo.link, AbortSignal.timeout(WAIT)) : photo.data;
  assertSize(data);
  const url = `/uploads/${await saveBytes(true, data)}`;
  await tx(async (t) => {
    const p = await t.one("UPDATE products SET image_url=$2, photo_source=$3, updated_at=now() WHERE id=$1 AND NOT is_deleted RETURNING group_id", [productId, url, sourceOf(photo)]);
    if (p) await t.run("UPDATE products SET image_url=$2 WHERE group_id=$1 AND image_url IS NULL AND NOT is_deleted", [p.groupId, url]); // other sizes without their own
  });
}

let queue: Promise<unknown> = Promise.resolve();
/** Downloads go on after the answer: hundreds of photos take minutes. The shop hears when they are done. */
export function fetchPhotos(vendorId: number, jobs: { productId: number; name: string; photo: Photo }[]) {
  if (!jobs.length) return;
  queue = queue.then(async () => {
    const left = [...jobs], failed: string[] = [];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let j = left.shift(); j; j = left.shift()) {
        try { await addPhoto(j.productId, j.photo); }
        catch (e) { failed.push(j.name); if (!(e instanceof ApiError)) console.warn("photo", j.productId, (e as Error).message); }
      }
    }));
    const { ownerUserId } = (await db.one("SELECT owner_user_id FROM vendors WHERE id=$1", [vendorId]))!, n = jobs.length - failed.length;
    await notify(db, { userId: ownerUserId, side: "shop", tag: "photos", title: "Photos from your file are ready",
      body: failed.length ? `${n} added, ${failed.length} did not work: ${failed.slice(0, 5).join(", ")}${failed.length > 5 ? "…" : ""}` : `${n} added` });
    void flushPush();
  }).catch((e) => console.error("photos", e));
}
/** For tests: everything asked for so far is done. */
export const photosDone = () => queue;

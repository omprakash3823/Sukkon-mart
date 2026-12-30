import { inflateRawSync } from "node:zlib";
import { badRequest } from "./http.js";

/** Reads the first sheet of an .xlsx file, or a .csv file, as rows of text. Only what a product list needs: no formulas are run. */

const MAX_PART = 20 * 1024 * 1024; // unpacked, so that a tiny file cannot fill the memory
const broken = () => badRequest("bad_file", "This file can't be read. Save it as .xlsx or .csv and try again.");

/** The files inside a zip, unpacked one by one when asked for. */
function unzip(b: Buffer): (name: string) => string | null {
  let end = b.length - 22;
  while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw broken();
  const files = new Map<string, { method: number; size: number; at: number }>();
  for (let at = b.readUInt32LE(end + 16), n = b.readUInt16LE(end + 10); n > 0; n--) {
    if (b.readUInt32LE(at) !== 0x02014b50) throw broken();
    const name = b.readUInt16LE(at + 28), extra = b.readUInt16LE(at + 30), comment = b.readUInt16LE(at + 32);
    files.set(b.toString("utf8", at + 46, at + 46 + name), { method: b.readUInt16LE(at + 10), size: b.readUInt32LE(at + 20), at: b.readUInt32LE(at + 42) });
    at += 46 + name + extra + comment;
  }
  return (name) => {
    const f = files.get(name);
    if (!f) return null;
    const from = f.at + 30 + b.readUInt16LE(f.at + 26) + b.readUInt16LE(f.at + 28), data = b.subarray(from, from + f.size);
    return (f.method === 0 ? data : inflateRawSync(data, { maxOutputLength: MAX_PART })).toString("utf8");
  };
}
const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (s: string) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
  const n = hex ? parseInt(hex, 16) : dec ? Number(dec) : NaN;
  return n <= 0x10ffff ? String.fromCodePoint(n) : ENTITY[name] ?? all;
});
/** All <t> texts of a cell; phonetic hints (<rPh>) are not part of it. */
const texts = (xml: string) => [...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => plain(m[1]!)).join("");
const column = (ref: string) => [...ref.replace(/\d/g, "")].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;

function xlsx(b: Buffer, maxRows: number): string[][] {
  const read = unzip(b);
  const id = /<sheet\s[^>]*?r:id="([^"]+)"/.exec(read("xl/workbook.xml") ?? "")?.[1];
  const link = [...(read("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${id}"`));
  const target = /Target="([^"]+)"/.exec(link ?? "")?.[1];
  const sheet = read(target ? (target.startsWith("/") ? target.slice(1) : `xl/${target}`) : "xl/worksheets/sheet1.xml");
  if (!sheet) throw broken();
  const shared = [...(read("xl/sharedStrings.xml") ?? "").matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>|<si\s*\/>/g)].map((m) => texts(m[1] ?? ""));
  const rows: string[][] = [];
  for (const [, row] of sheet.matchAll(/<row(?:\s[^>]*[^/])?>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const [, attrs, body = ""] of row!.matchAll(/<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\sr="([A-Z]+)\d+"/.exec(attrs ?? "")?.[1], type = /\st="(\w+)"/.exec(attrs ?? "")?.[1], n = ref ? column(ref) : cells.length;
      if (n > 60) continue;
      const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? "";
      while (cells.length < n) cells.push("");
      // Excel stores 0.1 + 0.2 as 0.30000000000000004; nobody typed that.
      cells[n] = type === "s" ? shared[Number(v)] ?? "" : type === "inlineStr" ? texts(body) : type || v === "" ? plain(v) : String(Number(Number(v).toPrecision(14)));
    }
    rows.push(cells);
    if (rows.length > maxRows) break;
  }
  return rows;
}
function csv(text: string, maxRows: number): string[][] {
  const s = text.replace(/^\uFEFF/, ""), first = s.split("\n", 1)[0]!, sep = [",", ";", "\t"].reduce((a, c) => (first.split(c).length > first.split(a).length ? c : a), ",");
  const rows: string[][] = [[]];
  let cell = "", quoted = false;
  for (let i = 0; i < s.length && rows.length <= maxRows + 1; i++) {
    const c = s[i]!;
    if (quoted) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"' && cell === "") quoted = true;
    else if (c === sep) { rows.at(-1)!.push(cell); cell = ""; }
    else if (c === "\n") { rows.at(-1)!.push(cell); cell = ""; rows.push([]); }
    else if (c !== "\r") cell += c;
  }
  rows.at(-1)!.push(cell);
  return rows;
}
export function readSheet(file: Buffer, maxRows: number): string[][] {
  if (file.readUInt32LE && file.length > 22 && file.readUInt32LE(0) === 0x04034b50) {
    try { return xlsx(file, maxRows); } catch { throw broken(); } // a damaged zip fails in many ways
  }
  if (file.includes(0)) throw broken(); // an old .xls, or something else that is not text
  return csv(file.toString("utf8"), maxRows);
}

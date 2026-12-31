import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { badRequest } from "./http.js";

/** Reads the first sheet of an .xlsx file, or a .csv file, as rows of text, with the pictures on them. Only what a product list needs: no formulas are run. */

const MAX_PART = 20 * 1024 * 1024; // unpacked, so that a tiny file cannot fill the memory
const broken = () => badRequest("bad_file", "This file can't be read. Save it as .xlsx or .csv and try again.");

/** `numbers` are the row numbers as Excel shows them; `pictures` holds the first picture on a row, by that number. */
export type Sheet = { rows: string[][]; numbers: number[]; pictures: Map<number, Buffer> };

/** The files inside a zip, unpacked one by one when asked for. */
function unzip(b: Buffer): (name: string) => Buffer | null {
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
    return f.method === 0 ? data : inflateRawSync(data, { maxOutputLength: MAX_PART });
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

const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
/** What a part points at: relationship id -> full name inside the zip. */
function links(read: (name: string) => string | null, part: string): Map<string, string> {
  const cut = part.lastIndexOf("/"), folder = part.slice(0, cut), out = new Map<string, string>();
  for (const [tag] of (read(`${folder}/_rels/${part.slice(cut + 1)}.rels`) ?? "").matchAll(/<Relationship\s[^>]*>/g)) {
    const id = attr(tag, "Id"), target = attr(tag, "Target");
    if (id && target && attr(tag, "TargetMode") !== "External") out.set(id, path.posix.normalize(target.startsWith("/") ? target.slice(1) : `${folder}/${target}`));
  }
  return out;
}
/** Pictures lying over the cells, each on the row where its top edge is. */
function floating(read: (name: string) => string | null, sheetPart: string, sheet: string): [number, string][] {
  const drawing = links(read, sheetPart).get(/<drawing\s[^>]*?r:id="([^"]+)"/.exec(sheet)?.[1] ?? "");
  if (!drawing) return [];
  const media = links(read, drawing), out: [number, string][] = [];
  for (const [, , body] of (read(drawing) ?? "").matchAll(/<(?:\w+:)?(twoCellAnchor|oneCellAnchor)\b[^>]*>([\s\S]*?)<\/(?:\w+:)?\1>/g)) {
    const row = /<(?:\w+:)?from>[\s\S]*?<(?:\w+:)?row>(\d+)</.exec(body!)?.[1], file = media.get(/r:embed="([^"]+)"/.exec(body!)?.[1] ?? "");
    if (row && file) out.push([Number(row) + 1, file]);
  }
  return out;
}
/** Pictures that newer Excel puts inside a cell: the cell has a number (vm) that leads to the file in four steps. */
function inCells(read: (name: string) => string | null, sheet: string): [number, string][] {
  const cells = [...sheet.matchAll(/<c\s[^>]*?\bvm="\d+"[^>]*>/g)].map(([tag]) => ({ row: Number(/\d+$/.exec(attr(tag, "r") ?? "")?.[0]), vm: Number(attr(tag, "vm")) }));
  if (!cells.length) return [];
  const meta = read("xl/metadata.xml") ?? "", part = "xl/richData/richValueRel.xml", files = links(read, part);
  const kinds = [...(/<valueMetadata[\s\S]*?<\/valueMetadata>/.exec(meta)?.[0] ?? "").matchAll(/<rc\s[^>]*>/g)].map(([t]) => Number(attr(t, "v")));
  const values = [...meta.matchAll(/<(?:\w+:)?rvb\s[^>]*>/g)].map(([t]) => Number(attr(t, "i")));
  const rich = [...(read("xl/richData/rdrichvalue.xml") ?? "").matchAll(/<rv\s[^>]*>\s*<v>(\d+)<\/v>/g)].map((m) => Number(m[1]));
  const ids = [...(read(part) ?? "").matchAll(/<rel\s[^>]*>/g)].map(([t]) => attr(t, "r:id") ?? "");
  return cells.flatMap(({ row, vm }) => { const file = files.get(ids[rich[values[kinds[vm - 1]!]!]!] ?? ""); return row && file ? [[row, file] as [number, string]] : []; });
}

function xlsx(b: Buffer, maxRows: number): Sheet {
  const bytes = unzip(b), read = (name: string) => bytes(name)?.toString("utf8") ?? null;
  const id = /<sheet\s[^>]*?r:id="([^"]+)"/.exec(read("xl/workbook.xml") ?? "")?.[1];
  const link = [...(read("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${id}"`));
  const target = /Target="([^"]+)"/.exec(link ?? "")?.[1];
  const part = target ? (target.startsWith("/") ? target.slice(1) : `xl/${target}`) : "xl/worksheets/sheet1.xml", sheet = read(part);
  if (!sheet) throw broken();
  const shared = [...(read("xl/sharedStrings.xml") ?? "").matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>|<si\s*\/>/g)].map((m) => texts(m[1] ?? ""));
  const rows: string[][] = [], numbers: number[] = [];
  for (const [, about, row] of sheet.matchAll(/<row(\s[^>]*[^/])?>([\s\S]*?)<\/row>/g)) {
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
    numbers.push(Number(attr(about ?? "", "r")) || (numbers.at(-1) ?? 0) + 1); // empty rows are not in the file
    if (rows.length > maxRows) break;
  }
  const used = new Set(numbers), pictures = new Map<number, Buffer>();
  for (const [row, file] of [...inCells(read, sheet), ...floating(read, part, sheet)]) {
    const data = used.has(row) && !pictures.has(row) && bytes(file);
    if (data) pictures.set(row, data);
  }
  return { rows, numbers, pictures };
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
export function readSheet(file: Buffer, maxRows: number): Sheet {
  if (file.readUInt32LE && file.length > 22 && file.readUInt32LE(0) === 0x04034b50) {
    try { return xlsx(file, maxRows); } catch { throw broken(); } // a damaged zip fails in many ways
  }
  if (file.includes(0)) throw broken(); // an old .xls, or something else that is not text
  const rows = csv(file.toString("utf8"), maxRows);
  return { rows, numbers: rows.map((_, i) => i + 1), pictures: new Map() };
}

import path from "node:path";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { STATES } from "../lib/gst.js";
import type { Bill } from "./invoices.js";

type Printed = { number: string; issuedAt: string | Date; bill: Bill; irn?: { no: string; date: string; qr: string } | "waiting" | null };
type Align = "left" | "right";
const LEFT = 36, RIGHT = 559, BOTTOM = 800; // A4 is 595 x 842 points
const GREEN = "#1f7a0c", INK = "#1c2419", MUTED = "#5d6a57", RULE = "#cfd8ca";
const font = (f: string) => path.resolve("fonts", `${f}.ttf`);

const money = (paise: number) => (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rate = (bps: number | null) => (bps == null ? "-" : `${bps / 100}%`);
const state = (code: string) => (code ? `${STATES[code] ?? "Unknown"} (${code})` : "");
const date = (d: string | Date, time = false) =>
  new Date(d).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", ...(time && { hour: "2-digit", minute: "2-digit" }) });

class Page {
  y = 36;
  constructor(readonly doc: PDFKit.PDFDocument) {}
  /** Latin and Hindi letters live in different fonts, so one word can need both. */
  private runs = (word: string) => word.split(/([\u0900-\u097F\u200C\u200D]+)/).filter(Boolean).map((s) => [s, /[\u0900-\u097F]/.test(s)] as const);
  private use(hindi: boolean, bold: boolean, size: number) { this.doc.font(`${hindi ? "hi" : "en"}${bold ? "-bold" : ""}`).fontSize(size); }
  private width(s: string, bold: boolean, size: number) {
    return this.runs(s).reduce((a, [run, hindi]) => { this.use(hindi, bold, size); return a + this.doc.widthOfString(run); }, 0);
  }
  private wrap(text: string, w: number, bold: boolean, size: number): string[] {
    const lines: string[] = [];
    let line = "";
    for (let word of text.split(/\s+/).filter(Boolean)) {
      if (line && this.width(`${line} ${word}`, bold, size) > w) { lines.push(line); line = ""; }
      while (!line && this.width(word, bold, size) > w && word.length > 1) { // one very long word
        let n = word.length - 1;
        while (n > 1 && this.width(word.slice(0, n), bold, size) > w) n--;
        lines.push(word.slice(0, n)); word = word.slice(n);
      }
      line = line ? `${line} ${word}` : word;
    }
    return line ? [...lines, line] : lines;
  }
  height = (text: string, w: number, bold = false, size = 9) => this.wrap(text, w, bold, size).length * size * 1.4;
  /** Draws wrapped text and returns its height. Does not move `y`. */
  text(text: string, x: number, y: number, w: number, o: { bold?: boolean; size?: number; align?: Align; color?: string } = {}): number {
    const { bold = false, size = 9, align = "left", color = INK } = o;
    const lines = this.wrap(text, w, bold, size);
    lines.forEach((l, i) => {
      let at = align === "right" ? x + w - this.width(l, bold, size) : x;
      for (const [run, hindi] of this.runs(l)) {
        this.use(hindi, bold, size);
        this.doc.fillColor(color).text(run, at, y + i * size * 1.4 + size, { lineBreak: false, baseline: "alphabetic" });
        at += this.doc.widthOfString(run);
      }
    });
    return lines.length * size * 1.4;
  }
  rule() { this.doc.moveTo(LEFT, this.y).lineTo(RIGHT, this.y).lineWidth(0.7).strokeColor(RULE).stroke(); }
}

function drawBill(doc: PDFKit.PDFDocument, { number, issuedAt, bill: b, irn }: Printed, qr: Buffer | null) {
  const p = new Page(doc), half = (RIGHT - LEFT - 20) / 2, mid = LEFT + half + 20;
  // The law wants the seller's name as large as the marketplace's, so both use the same size.
  p.text(b.seller.name, LEFT, p.y, half, { bold: true, size: 14, color: GREEN });
  p.text(b.title, mid, p.y, half, { bold: true, size: 14, align: "right" });
  p.y += Math.max(p.height(b.seller.name, half, true, 14), p.height(b.title, half, true, 14)) + 4;
  const block = (rows: (string | false | undefined)[], x: number, align: Align) => {
    let y = p.y;
    for (const r of rows) if (r) y += p.text(r, x, y, half, { align });
    return y;
  };
  p.y = Math.max(
    block([b.seller.owner && `Owner: ${b.seller.owner}`, b.seller.address, b.seller.state && `State: ${state(b.seller.state)}`, b.seller.gstin && `GSTIN: ${b.seller.gstin}`, b.seller.fssai && `FSSAI: ${b.seller.fssai}`], LEFT, "left"),
    block([`No. ${number}`, `Date: ${date(issuedAt)}`, b.orderCode && `Order: ${b.orderCode}`, b.orderCode && `Ordered: ${date(b.orderedAt, true)}`, b.period && `Period: ${b.period}`, b.against && `Against bill: ${b.against}`, b.reason && `Reason: ${b.reason}`], mid, "right")) + 8;
  if (b.orderCode) p.text("Sold through", mid, p.y, half, { align: "right", color: MUTED });
  if (b.orderCode) p.text("Sukoon Mart", mid, p.y + 13, half, { bold: true, size: 14, align: "right", color: GREEN });
  let y = p.y + p.text("Bill to", LEFT, p.y, half, { color: MUTED });
  for (const r of [`${b.buyer.name}, ${b.buyer.phone}`, b.buyer.address, b.buyer.gstin && `GSTIN: ${b.buyer.gstin}`, b.shipTo && `Deliver to: ${b.shipTo.name}, ${b.shipTo.address}`, b.buyer.state && `Place of supply: ${state(b.buyer.state)}`]) if (r) y += p.text(r, LEFT, y, half);
  p.y = Math.max(y, p.y + 33) + 12;

  const taxCols: [string, (l: Bill["lines"][number]) => string, number][] =
    b.tax === "none" ? []
    : b.tax === "igst" ? [["Taxable", (l) => money(l.taxable), 62], ["GST", (l) => rate(l.gstBps), 34], ["IGST", (l) => money(l.igst), 50]]
    : [["Taxable", (l) => money(l.taxable), 62], ["GST", (l) => rate(l.gstBps), 34], ["CGST", (l) => money(l.cgst), 48], [b.tax === "cgst_utgst" ? "UTGST" : "SGST", (l) => money(l.sgst), 48]];
  const cols: { head: string; cell: (l: Bill["lines"][number], i: number) => string; w: number; align: Align }[] = [
    { head: "#", cell: (_l, i) => String(i + 1), w: 18, align: "left" },
    { head: "Item", cell: (l) => (l.unit ? `${l.name} (${l.unit})` : l.name), w: 0, align: "left" },
    { head: b.codeLabel, cell: (l) => l.code || "-", w: 52, align: "left" },
    { head: "Qty", cell: (l) => String(l.qty), w: 26, align: "right" },
    { head: "Price", cell: (l) => money(l.price), w: 52, align: "right" },
    ...taxCols.map(([head, cell, w]) => ({ head, cell, w, align: "right" as Align })),
    { head: "Total", cell: (l) => money(l.total), w: 60, align: "right" },
  ];
  cols[1]!.w = RIGHT - LEFT - cols.reduce((a, c) => a + c.w, 0);
  const row = (cells: string[], bold: boolean) => {
    const h = Math.max(...cells.map((c, i) => p.height(c, cols[i]!.w - 6, bold, 8.5)));
    let x = LEFT;
    cells.forEach((c, i) => { p.text(c, x + 3, p.y, cols[i]!.w - 6, { bold, size: 8.5, align: cols[i]!.align }); x += cols[i]!.w; });
    p.y += h + 4; p.rule(); p.y += 4;
  };
  const header = () => { p.rule(); p.y += 4; row(cols.map((c) => c.head), true); };
  const room = (h: number, again = false) => { if (p.y + h > BOTTOM) { doc.addPage(); p.y = 36; if (again) header(); } };
  header();
  b.lines.forEach((l, i) => {
    const cells = cols.map((c) => c.cell(l, i));
    room(Math.max(...cells.map((c, n) => p.height(c, cols[n]!.w - 6, false, 8.5))) + 8, true);
    row(cells, false);
  });

  const sum = (k: "taxable" | "cgst" | "sgst" | "igst") => b.lines.reduce((a, l) => a + l[k], 0);
  room(150);
  const total = (name: string, amount: number, bold = false) => {
    p.text(name, RIGHT - 240, p.y, 140, { bold, size: bold ? 11 : 9, align: "right" });
    p.y += p.text(`₹${money(amount)}`, RIGHT - 97, p.y, 94, { bold, size: bold ? 11 : 9, align: "right" }) + 2;
  };
  p.y += 4;
  if (b.tax !== "none") {
    total("Taxable and exempt value", sum("taxable"));
    if (b.tax === "igst") total("IGST", sum("igst"));
    else { total("CGST", sum("cgst")); total(b.tax === "cgst_utgst" ? "UTGST" : "SGST", sum("sgst")); }
  }
  total(b.against ? "Total credited" : "Total", b.total, true);
  p.y += 10;
  for (const line of [b.tax !== "none" && `${b.period ? "" : "Prices include GST. "}Tax payable on reverse charge: No.`, b.note, "This is a computer-generated bill."]) if (line) p.y += p.text(line, LEFT, p.y, RIGHT - LEFT, { color: MUTED, size: 8.5 });
  if (irn === "waiting") p.y += p.text("E-invoice number (IRN) not received yet. Ask for this bill again later: the final one carries the number and a QR code.", LEFT, p.y + 4, RIGHT - LEFT, { bold: true, size: 8.5 });
  else if (irn && qr) {
    room(170);
    doc.image(qr, LEFT, p.y + 8, { width: 150 });
    let at = p.y + 16;
    for (const [line, bold] of [["E-invoice", true], [`IRN: ${irn.no}`, false], [`Registered: ${irn.date}`, false]] as const) at += p.text(line, LEFT + 165, at, RIGHT - LEFT - 165, { bold }) + 2;
  }
}

/** One PDF, with each bill starting on its own page. */
export async function billsPdf(bills: Printed[]): Promise<Buffer> {
  const codes = await Promise.all(bills.map((b) => (b.irn && b.irn !== "waiting" ? QRCode.toBuffer(b.irn.qr, { errorCorrectionLevel: "L", margin: 1, scale: 6 }) : null)));
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 0, autoFirstPage: false, info: { Title: bills.map((b) => b.number).join(", "), Author: "Sukoon Mart" } });
    const parts: Buffer[] = [];
    doc.on("data", (c: Buffer) => parts.push(c)).on("end", () => resolve(Buffer.concat(parts))).on("error", reject);
    doc.registerFont("en", font("NotoSans-Regular")).registerFont("en-bold", font("NotoSans-Bold"))
      .registerFont("hi", font("NotoSansDevanagari-Regular")).registerFont("hi-bold", font("NotoSansDevanagari-Bold"));
    try { bills.forEach((b, i) => { doc.addPage(); drawBill(doc, b, codes[i]!); }); } catch (e) { return reject(e as Error); }
    doc.end();
  });
}

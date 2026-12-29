import { db, type Row } from "../db.js";
import { STATES } from "../lib/gst.js";
import { type Bill, dateOf } from "./invoices.js";

export const IST_MONTH = (col: string) => `to_char(${col} AT TIME ZONE 'Asia/Kolkata','YYYY-MM')`;
const NUMBERS = ["taxable", "cgst", "sgst", "igst", "total"] as const;
type Sums = Record<(typeof NUMBERS)[number], number>;
const add = (to: Sums, l: Sums, sign: number) => { for (const k of NUMBERS) to[k] += sign * l[k]; };
const zero = (): Sums => ({ taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 });

/**
 * Everything billed in one month (Indian time), for an accountant. Credit notes count as negative.
 * `mine` = what you file yourself: your own store, delivery fees and commission. A number = one shop's own goods bills.
 */
export async function gstReport(month: string, seller: "mine" | "all" | number) {
  const bills = await db.many(
    `SELECT i.number, i.kind, i.seller, i.issued_at, i.data FROM invoices i LEFT JOIN vendor_orders vo ON vo.id=i.vendor_order_id LEFT JOIN vendors v ON v.id=vo.vendor_id CROSS JOIN settings s
     WHERE ${IST_MONTH("i.issued_at")}=$1 AND ($2='all' OR ($2='mine' AND (i.seller='platform' OR v.is_platform_store OR (s.business_gstin<>'' AND i.data->'seller'->>'gstin'=s.business_gstin)))
       OR (i.seller='shop' AND v.id::text=$2)) ORDER BY i.id`, [month, String(seller)]);
  const totals = zero(), hsn = new Map<string, Sums & { sellerGstin: string; code: string; gstBps: number | null; qty: number }>();
  const rows: Row[] = [];
  for (const b of bills) {
    const d = b.data as Bill, sign = b.kind === "credit_note" ? -1 : 1;
    const perRate = new Map<number | null, Sums>();
    for (const l of d.lines) {
      add(totals, l, sign);
      if (!perRate.has(l.gstBps)) perRate.set(l.gstBps, zero());
      add(perRate.get(l.gstBps)!, l, sign);
      const key = `${d.seller.gstin}|${l.code}|${l.gstBps}`;
      if (!hsn.has(key)) hsn.set(key, { ...zero(), sellerGstin: d.seller.gstin, code: l.code, gstBps: l.gstBps, qty: 0 });
      const h = hsn.get(key)!;
      add(h, l, sign); h.qty += sign * l.qty;
    }
    for (const [gstBps, sums] of perRate) rows.push({
      number: b.number, date: dateOf(b.issuedAt), kind: d.title, against: d.against ?? "", order: d.orderCode || d.period, sellerName: d.seller.name, sellerGstin: d.seller.gstin,
      buyerName: d.buyer.name, buyerGstin: d.buyer.gstin ?? "", place: d.buyer.state, gstBps, ...sums,
    });
  }
  const gstr8 = await db.many(
    `SELECT e.seller_no, e.registered, e.place, max(v.store_name) AS store_name, coalesce(sum(e.value) FILTER (WHERE e.value>0),0) AS supplied, coalesce(-sum(e.value) FILTER (WHERE e.value<0),0) AS returned,
       sum(e.value) AS net, sum(e.cgst) AS cgst, sum(e.sgst) AS sgst, sum(e.igst) AS igst
     FROM tcs_entries e JOIN vendors v ON v.id=e.vendor_id WHERE ${IST_MONTH("e.created_at")}=$1 GROUP BY 1,2,3 ORDER BY 2 DESC, 4, 3`, [month]);
  // Goods that left without a bill are missing from these figures, so say so.
  const missing = await db.many(
    `SELECT DISTINCT 'SM' || (100000 + vo.order_id) AS code FROM vendor_orders vo JOIN orders o ON o.id=vo.order_id JOIN order_events e ON e.vendor_order_id=vo.id AND e.status='out_for_delivery' CROSS JOIN settings s
     WHERE vo.status IN ('out_for_delivery','delivered') AND o.created_at >= s.invoices_from AND ${IST_MONTH("e.created_at")}=$1
       AND (NOT EXISTS (SELECT 1 FROM invoices i WHERE i.vendor_order_id=vo.id AND i.seller='shop')
         OR (vo.delivery_share > 0 AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.vendor_order_id=vo.id AND i.seller='platform'))) ORDER BY 1`, [month]);
  return { totals, bills: bills.filter((b) => b.kind === "invoice").length, creditNotes: bills.filter((b) => b.kind === "credit_note").length, rows, hsn: [...hsn.values()], gstr8, missing: missing.map((m) => m.code) };
}

type Report = Awaited<ReturnType<typeof gstReport>>;
const rupees = (p: number) => (p / 100).toFixed(2);
const pct = (bps: number | null) => (bps == null ? "" : bps / 100);
const state = (c: string) => (c ? `${c}-${STATES[c] ?? ""}` : "");
/** Text that starts like a formula gets a quote in front, or a spreadsheet would run a shop name such as "=HYPERLINK(...)". */
const cell = (v: unknown) => {
  const s = typeof v === "string" && /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : String(v ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
// The mark at the start tells Excel the file is UTF-8, so Hindi names survive.
const csv = (head: string[], rows: unknown[][]) => "\uFEFF" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";

export function reportCsv(file: "bills" | "hsn" | "gstr8", r: Report): string {
  const tax = (x: Row) => [rupees(x.taxable), rupees(x.cgst), rupees(x.sgst), rupees(x.igst), rupees(x.total)];
  if (file === "bills") return csv(
    ["Number", "Date", "Type", "Against", "Order / period", "Seller", "Seller GSTIN", "Buyer", "Buyer GSTIN", "Place of supply", "GST %", "Taxable value", "CGST", "SGST/UTGST", "IGST", "Total"],
    r.rows.map((x) => [x.number, x.date, x.kind, x.against, x.order, x.sellerName, x.sellerGstin, x.buyerName, x.buyerGstin, state(x.place), pct(x.gstBps), ...tax(x)]));
  if (file === "hsn") return csv(["Seller GSTIN", "HSN/SAC", "GST %", "Quantity", "Taxable value", "CGST", "SGST/UTGST", "IGST", "Total"],
    r.hsn.map((x) => [x.sellerGstin, x.code, pct(x.gstBps), x.qty, ...tax(x)]));
  return csv(["Seller", "GSTIN / enrolment number", "Registered", "Place of supply", "Supplied", "Returned", "Net value", "TCS CGST", "TCS SGST", "TCS IGST"],
    r.gstr8.map((x) => [x.storeName, x.sellerNo, x.registered ? "Yes" : "No", state(x.place), ...[x.supplied, x.returned, x.net, x.cgst, x.sgst, x.igst].map(rupees)]));
}

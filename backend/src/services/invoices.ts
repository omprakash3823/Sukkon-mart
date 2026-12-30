import { createHash, randomBytes } from "node:crypto";
import { db, tx, type Db, type Row } from "../db.js";
import { ApiError, conflict, notFound } from "../lib/http.js";
import { financialYear, isGstin, isUt, shopState, slice, splitTax, stateFromPincode } from "../lib/gst.js";
import { billsPdf } from "./invoicePdf.js";

export type BillLine = { name: string; code: string; qty: number; unit: string; price: number; gstBps: number | null; taxable: number; cgst: number; sgst: number; igst: number; total: number; liable?: boolean };
/** Everything printed on a bill, frozen when it is issued. */
export type Bill = {
  title: string; orderCode: string; orderedAt: string; period?: string; // commission bills have a period, not an order
  note: string; codeLabel: "HSN" | "SAC";
  seller: { name: string; owner: string; address: string; gstin: string; fssai: string; state: string };
  buyer: { name: string; phone: string; address: string; state: string; gstin?: string };
  shipTo?: { name: string; address: string; state: string }; // when a business is billed at its registered address
  tax: "none" | "cgst_sgst" | "cgst_utgst" | "igst";
  lines: BillLine[]; total: number;
  against?: string; reason?: string; // credit notes only
};

/** A GST-registered shop that charges tax, as opposed to an unregistered one or one under the composition scheme. */
export const chargesGst = (v: Row) => v.gstin !== "" && v.gstScheme === "regular";

/**
 * True for a taxed bill to a registered business whose seller has to e-invoice. Expects invoices i, its shop v (may be null) and settings s.
 * Our own GSTIN follows Settings; every other shop has its own switch.
 */
export const EINVOICE_NEEDED = `(i.data->'seller'->>'gstin'<>'' AND coalesce(i.data->'buyer'->>'gstin','')<>'' AND i.data->>'tax'<>'none'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(i.data->'lines') l WHERE (l->>'gstBps')::int > 0)
  AND i.issued_at >= CASE WHEN i.data->'seller'->>'gstin'=s.business_gstin THEN s.einvoice_from ELSE v.einvoice_from END)`;

async function nextNumber(t: Db, prefix: string): Promise<string> {
  const series = `${prefix}-${financialYear(new Date())}`;
  const { last } = (await t.one(
    "INSERT INTO invoice_counters (series, last) VALUES ($1, 1) ON CONFLICT (series) DO UPDATE SET last = invoice_counters.last + 1 RETURNING last", [series]))!;
  return `${series}-${last}`;
}
const insert = async (t: Db, voId: number, seller: string, kind: string, prefix: string, data: Bill, refundId: number | null = null) =>
  t.run("INSERT INTO invoices (vendor_order_id, seller, kind, number, data, refund_id) VALUES ($1,$2,$3,$4,$5,$6)", [voId, seller, kind, await nextNumber(t, prefix), JSON.stringify(data), refundId]);

const taxKind = (from: string, to: string): Bill["tax"] => (from !== to ? "igst" : isUt(from) ? "cgst_utgst" : "cgst_sgst");
function titleOf(lines: BillLine[]) {
  const taxed = lines.some((l) => l.gstBps), exempt = lines.some((l) => !l.gstBps);
  return taxed && exempt ? "Invoice-cum-Bill of Supply" : taxed ? "Tax Invoice" : "Bill of Supply";
}

export const TOO_OLD = "This order is from before bills were added, so it has no bill.";

/**
 * Issues the bills of a dispatched shop order that don't exist yet. The caller holds the order lock.
 * Returns what is missing instead of throwing, because missing tax details must never stop a delivery.
 */
export async function issueBills(t: Db, voId: number): Promise<string | null> {
  const vo = (await t.one(
    `SELECT vo.*, o.address, o.buyer_gstin, o.buyer_name, o.buyer_address, o.coupon_code, o.created_at AS ordered_at, 'SM' || (100000 + o.id) AS code, o.created_at >= s.invoices_from AS billable
     FROM vendor_orders vo JOIN orders o ON o.id=vo.order_id CROSS JOIN settings s WHERE vo.id=$1`, [voId]))!;
  if (!["out_for_delivery", "delivered"].includes(vo.status)) return null;
  const have = new Set((await t.many("SELECT seller FROM invoices WHERE vendor_order_id=$1 AND kind='invoice'", [voId])).map((i) => i.seller));
  if (!vo.billable) return have.size ? null : TOO_OLD;
  const to = vo.address, s = (await t.one("SELECT * FROM settings WHERE id=1"))!;
  const area = await t.one("SELECT state_code FROM delivery_areas WHERE pincode=$1", [to.pincode]);
  const place: string | null = area?.stateCode || stateFromPincode(to.pincode);
  const delivery = [to.line1, to.landmark, to.city, to.pincode].filter(Boolean).join(", ");
  const base = {
    orderCode: vo.code, orderedAt: new Date(vo.orderedAt).toISOString(), note: "",
    buyer: { name: vo.buyerName || to.recipient, gstin: vo.buyerGstin, phone: to.phone, address: vo.buyerAddress || delivery, state: place ?? "" },
    ...(vo.buyerAddress && { shipTo: { name: to.recipient, address: delivery, state: place ?? "" } }),
  };
  const noPlace = `Choose the state of pincode ${to.pincode} in Delivery areas.`;
  const problems: string[] = [];

  if (!have.has("shop")) {
    const v = (await t.one("SELECT * FROM vendors WHERE id=$1", [vo.vendorId]))!;
    const items = await t.many("SELECT i.*, p.hsn, p.gst_bps FROM order_items i JOIN products p ON p.id=i.product_id WHERE i.vendor_order_id=$1 ORDER BY i.id", [voId]);
    const taxed = chargesGst(v), state = shopState(v);
    const incomplete = taxed ? items.filter((i) => !i.hsn || i.gstBps == null).map((i) => i.name) : [];
    if (v.gstin && !isGstin(v.gstin)) problems.push(`The GSTIN of ${v.storeName} is not valid. Correct it in Vendors > Edit.`);
    else if (incomplete.length) problems.push(`Add the HSN code and GST rate for: ${incomplete.join(", ")}.`);
    else if (taxed && !place) problems.push(noPlace);
    else {
      const tax = taxed ? taxKind(state!, place!) : "none";
      const lines: BillLine[] = items.map((i) => ({
        name: i.name, code: i.hsn, qty: i.qty, unit: i.unit, price: i.price, gstBps: taxed ? i.gstBps : null,
        ...splitTax(i.lineTotal, taxed ? i.gstBps : 0, tax === "igst"), total: i.lineTotal,
        ...(v.gstin && !taxed && { liable: i.gstBps !== 0 }), // composition: the bill shows no rate, but TCS needs to know
      }));
      await insert(t, voId, "shop", "invoice", `S${v.id}`, {
        ...base, codeLabel: "HSN", tax, lines, total: vo.subtotal,
        title: taxed ? titleOf(lines) : v.gstin ? "Bill of Supply" : "Bill",
        note: (vo.discount ? `Coupon ${vo.couponCode}: ₹${(vo.discount / 100).toFixed(2)} of this bill is paid by Sukoon Mart. ` : "") + (vo.wallet ? `₹${(vo.wallet / 100).toFixed(2)} was paid from the Sukoon Mart wallet. ` : "") + (taxed ? "" : v.gstin ? "Composition taxable person, not eligible to collect tax on supplies." : "The seller is not registered under GST, so no GST is charged."),
        seller: { name: v.storeName, owner: v.ownerName, address: `${v.address}, ${v.pincode}`, gstin: v.gstin, fssai: v.fssai, state: state ?? "" },
      });
    }
  }
  if (!have.has("platform") && vo.deliveryShare > 0) {
    const gstin: string = s.businessGstin;
    // A service to a registered business belongs to the state of its GSTIN; goods always follow the delivery address.
    const at: string | null = vo.buyerGstin ? vo.buyerGstin.slice(0, 2) : place;
    if (gstin && s.deliveryGstBps == null) problems.push("Set the GST rate on delivery in Settings.");
    else if (gstin && !at) { if (!problems.includes(noPlace)) problems.push(noPlace); }
    else {
      const from = gstin.slice(0, 2), tax = gstin ? taxKind(from, at!) : "none", bps = gstin ? s.deliveryGstBps : null;
      const line: BillLine = {
        name: "Delivery charge", code: gstin ? s.deliverySac : "", qty: 1, unit: "", price: vo.deliveryShare, gstBps: bps,
        ...splitTax(vo.deliveryShare, bps ?? 0, tax === "igst"), total: vo.deliveryShare,
      };
      await insert(t, voId, "platform", "invoice", "D", {
        ...base, buyer: { ...base.buyer, state: at ?? "" }, codeLabel: "SAC", tax, lines: [line], total: vo.deliveryShare, title: gstin ? titleOf([line]) : "Bill",
        note: gstin ? "" : "The seller is not registered under GST, so no GST is charged.",
        seller: { name: s.businessName || "Sukoon Mart", owner: "", address: s.businessAddress, gstin, fssai: "", state: from },
      });
    }
  }
  if (vo.status === "delivered") await bookTcs(t, voId); // the bill came after the delivery
  return problems.join(" ") || null;
}

/** What one refund covers. Quantities are per order item, in the order of the bill. */
export type Returned = { refundId: number; items: { before: number; qty: number }[]; delivery: boolean };

/** Cancelling or refunding after dispatch: a bill is never deleted, a credit note reverses it, fully or in part. */
export async function creditBills(t: Db, voId: number, reason: string, part?: Returned) {
  for (const i of await t.many("SELECT i.*, vo.vendor_id AS shop_id FROM invoices i JOIN vendor_orders vo ON vo.id=i.vendor_order_id WHERE i.vendor_order_id=$1 AND i.kind='invoice' ORDER BY i.id", [voId])) {
    const bill = i.data as Bill;
    let lines = bill.lines;
    if (part && i.seller === "platform" && !part.delivery) continue;
    if (part && i.seller === "shop") {
      lines = bill.lines.flatMap((l, n) => {
        const { before, qty } = part.items[n]!;
        if (!qty) return [];
        const tax = (whole: number) => slice(whole, before, before + qty, l.qty);
        const cgst = tax(l.cgst), sgst = tax(l.sgst), igst = tax(l.igst), total = l.price * qty;
        return [{ ...l, qty, cgst, sgst, igst, total, taxable: total - cgst - sgst - igst }];
      });
      if (!lines.length) continue;
    }
    await insert(t, voId, i.seller, "credit_note", i.seller === "shop" ? `C${i.shopId}` : "DC",
      { ...bill, lines, total: lines.reduce((a, l) => a + l.total, 0), title: "Credit Note", against: `${i.number} dated ${dateOf(i.issuedAt)}`, reason }, part?.refundId);
  }
}

/** Value that TCS applies to: taxed goods only. An unregistered seller's sales are reported in full. */
const tcsValue = (b: Bill) => b.lines.reduce((a, l) => a + (!b.seller.gstin || (l.liable ?? !!l.gstBps) ? l.taxable : 0), 0);

/** Notes a delivered order for GSTR-8 and holds back the TCS. Needs the goods bill, so it may run again once that exists. */
export async function bookTcs(t: Db, voId: number) {
  const s = (await t.one("SELECT tcs_mode, tcs_bps, business_gstin FROM settings WHERE id=1"))!;
  if (s.tcsMode === "off" || (await t.one("SELECT 1 FROM tcs_entries WHERE vendor_order_id=$1", [voId]))) return;
  const vo = (await t.one(
    `SELECT vo.vendor_id, v.is_platform_store, v.gst_enrolment, i.data,
       EXISTS (SELECT 1 FROM vendor_ledger WHERE vendor_order_id=vo.id AND type='cod_cash_held') AS shop_has_cash
     FROM vendor_orders vo JOIN vendors v ON v.id=vo.vendor_id LEFT JOIN invoices i ON i.vendor_order_id=vo.id AND i.seller='shop' AND i.kind='invoice' WHERE vo.id=$1`, [voId]))!;
  if (!vo.data || vo.isPlatformStore || (vo.shopHasCash && s.tcsMode !== "all")) return;
  const b = vo.data as Bill, no = b.seller.gstin || vo.gstEnrolment, value = tcsValue(b);
  if (!no || !value || no === s.businessGstin) return;
  const registered = b.seller.gstin !== "", inter = registered && b.buyer.state !== "" && b.buyer.state !== b.seller.state;
  const half = registered && !inter ? Math.round((value * s.tcsBps) / 20_000) : 0, igst = inter ? Math.round((value * s.tcsBps) / 10_000) : 0;
  await t.run("INSERT INTO tcs_entries (vendor_order_id, vendor_id, seller_no, registered, place, value, cgst, sgst, igst) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8)",
    [voId, vo.vendorId, no, registered, b.buyer.state || b.seller.state, value, half, igst]);
  if (half || igst) await t.run("INSERT INTO vendor_ledger (vendor_id, vendor_order_id, type, amount) VALUES ($1,$2,'tcs',$3)", [vo.vendorId, voId, -(2 * half + igst)]);
}
/** Gives back the TCS of refunded goods, from the credit note of the same refund. */
export async function returnTcs(t: Db, voId: number, refundId: number) {
  const first = await t.one("SELECT * FROM tcs_entries WHERE vendor_order_id=$1 AND refund_id IS NULL", [voId]);
  const note = await t.one("SELECT data FROM invoices WHERE refund_id=$1 AND seller='shop'", [refundId]);
  const value = note ? tcsValue(note.data as Bill) : 0;
  if (!first || !value) return;
  const { before } = (await t.one("SELECT coalesce(-sum(value),0) AS before FROM tcs_entries WHERE vendor_order_id=$1 AND refund_id IS NOT NULL", [voId]))!;
  const back = (whole: number) => slice(whole, before, before + value, first.value);
  const half = back(first.cgst), igst = back(first.igst);
  await t.run("INSERT INTO tcs_entries (vendor_order_id, refund_id, vendor_id, seller_no, registered, place, value, cgst, sgst, igst) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9)",
    [voId, refundId, first.vendorId, first.sellerNo, first.registered, first.place, -value, -half, -igst]);
  if (half || igst) await t.run("INSERT INTO vendor_ledger (vendor_id, vendor_order_id, type, amount, refund_id) VALUES ($1,$2,'tcs_reversal',$3,$4)", [first.vendorId, voId, 2 * half + igst, refundId]);
}

/**
 * Bills each shop for a finished month of commission and long-distance charges, with GST so the shop can claim it back.
 * Refunded commission of that month becomes one credit note. Safe to run as often as you like.
 */
export async function billCommission(): Promise<number> {
  const s = (await db.one("SELECT * FROM settings WHERE id=1"))!;
  if (!s.businessGstin) return 0;
  const rows = await db.many(
    `SELECT l.vendor_id, to_char(l.created_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM') AS period, l.type LIKE '%reversal' AS back, vo.commission_gst_bps AS bps,
       abs(sum(l.amount) FILTER (WHERE l.type LIKE 'commission_gst%')) AS gst, abs(sum(l.amount) FILTER (WHERE l.type NOT LIKE 'commission_gst%')) AS commission,
       count(DISTINCT l.vendor_order_id) AS orders, string_agg(DISTINCT 'SM' || (100000 + vo.order_id), ', ') AS codes
     FROM vendor_ledger l JOIN vendor_orders vo ON vo.id=l.vendor_order_id
     WHERE l.type LIKE 'commission%' AND vo.commission_gst_bps IS NOT NULL AND l.created_at < date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'
       AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.vendor_id=l.vendor_id AND i.period=to_char(l.created_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM')
         AND i.kind = CASE WHEN l.type LIKE '%reversal' THEN 'credit_note' ELSE 'invoice' END)
     GROUP BY 1,2,3,4 ORDER BY 2,1,3,4`);
  rows.push(...await db.many(
    `SELECT vendor_id, to_char(created_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM') AS period, false AS back, gst_bps AS bps,
       -sum(amount) FILTER (WHERE type='range_fee_gst') AS gst, -sum(amount) FILTER (WHERE type='range_fee') AS commission, string_agg(DISTINCT note, '; ') AS range_months
     FROM vendor_ledger l
     WHERE type IN ('range_fee','range_fee_gst') AND gst_bps IS NOT NULL AND created_at < date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'
       AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.vendor_id=l.vendor_id AND i.period=to_char(l.created_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM') AND i.kind='invoice')
     GROUP BY 1,2,4 ORDER BY 2,1,4`));
  const groups = new Map<string, Row[]>();
  for (const r of rows) { const k = `${r.vendorId}|${r.period}|${r.back}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  for (const lines of groups.values()) await tx(async (t) => {
    const { vendorId, period, back } = lines[0]!, kind = back ? "credit_note" : "invoice";
    const v = (await t.one("SELECT v.*, u.phone FROM vendors v JOIN users u ON u.id=v.owner_user_id WHERE v.id=$1 FOR UPDATE OF v", [vendorId]))!; // two servers cannot bill the same month
    if (await t.one("SELECT 1 FROM invoices WHERE vendor_id=$1 AND period=$2 AND kind=$3", [vendorId, period, kind])) return;
    const from = s.businessGstin.slice(0, 2), to = shopState(v) ?? from, tax = taxKind(from, to);
    const bill: Bill = {
      title: back ? "Credit Note" : "Tax Invoice", orderCode: "", orderedAt: "", period: monthName(period), codeLabel: "SAC", tax,
      note: lines.some((r) => r.rangeMonths) ? "GST is added to the charges." : "GST is added to the commission.",
      seller: { name: s.businessName || "Sukoon Mart", owner: "", address: s.businessAddress, gstin: s.businessGstin, fssai: "", state: from },
      buyer: { name: v.storeName, phone: v.phone, address: `${v.address}, ${v.pincode}`, state: to, gstin: v.gstin },
      lines: lines.map((r) => {
        const gst = r.gst ?? 0, half = tax === "igst" ? 0 : gst / 2;
        return { name: r.rangeMonths ? `Long-distance delivery (${r.rangeMonths})` : `${back ? "Commission returned" : "Commission"}, ${r.orders} order${r.orders === 1 ? "" : "s"}`, code: s.commissionSac, qty: 1, unit: "", price: r.commission, gstBps: r.bps,
          taxable: r.commission, cgst: half, sgst: half, igst: tax === "igst" ? gst : 0, total: r.commission + gst };
      }),
      total: lines.reduce((a, r) => a + r.commission + (r.gst ?? 0), 0),
      ...(back && { against: "commission bills of these orders", reason: `Refunded orders: ${lines.map((r) => r.codes).join(", ")}` }),
    };
    await t.run("INSERT INTO invoices (vendor_id, period, seller, kind, number, data) VALUES ($1,$2,'platform',$3,$4,$5)", [vendorId, period, kind, await nextNumber(t, back ? "MC" : "M"), JSON.stringify(bill)]);
  });
  return groups.size;
}
export const monthName = (period: string) => new Date(`${period}-01T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", month: "long", year: "numeric" });
export const commissionBills = (vendorId: number | null) => db.many(
  `SELECT i.id, i.number, i.kind, i.period, i.issued_at, i.data->'buyer'->>'name' AS store_name, (i.data->>'total')::int AS total
   FROM invoices i WHERE i.vendor_id IS NOT NULL AND ($1::int IS NULL OR i.vendor_id=$1) ORDER BY i.id DESC LIMIT 100`, [vendorId]);
export async function commissionBillLink(id: number, vendorId: number | null) {
  const i = await db.one("SELECT id, number FROM invoices WHERE id=$1 AND vendor_id IS NOT NULL AND ($2::int IS NULL OR vendor_id=$2)", [id, vendorId]);
  if (!i) throw notFound("Bill");
  return makeLink([i.id], `${i.number}.pdf`);
}

export const dateOf = (d: string | Date) => new Date(d).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });

/** Makes any bill that is due, then returns a link that works for 10 minutes. Callers check who may see the order. */
export async function billLink(orderId: number, who: "customer" | "vendor" | "admin", vendorOrderId?: number): Promise<{ path: string }> {
  const { ids, problems, status } = await tx(async (t) => {
    if (!(await t.one("SELECT id FROM orders WHERE id=$1 FOR UPDATE", [orderId]))) throw notFound("Order");
    const vos = await t.many("SELECT id, status FROM vendor_orders WHERE order_id=$1 AND ($2::int IS NULL OR id=$2) ORDER BY id", [orderId, vendorOrderId ?? null]);
    const problems: string[] = [];
    for (const vo of vos) { const p = await issueBills(t, vo.id); if (p && !problems.includes(p)) problems.push(p); }
    const rows = await t.many("SELECT id FROM invoices WHERE vendor_order_id = ANY($1) AND ($2 OR seller='shop') ORDER BY vendor_order_id, id", [vos.map((v) => v.id), who !== "vendor"]);
    return { ids: rows.map((r) => r.id), problems, status: vos.map((v) => v.status) };
  });
  if (!ids.length) {
    if (problems.length) throw conflict("bill_incomplete", who === "customer" && !problems[0]!.startsWith("This order") ? "The bill isn't ready yet. The shop still has to complete its tax details." : problems.join(" "));
    throw conflict("no_bill", status.every((s) => s === "cancelled" || s === "refunded") ? "This order has no bill." : "The bill is ready once the order is out for delivery.");
  }
  // The admin should hear about a missing part, not get a file that quietly leaves it out.
  if (who === "admin" && problems.length) throw conflict("bill_incomplete", problems.join(" "));
  return makeLink(ids, `SM${100000 + orderId}.pdf`);
}
export type Report = { type: "csv" | "json"; body: string };
/** `report` is a finished file, for a link that isn't to bills. */
export async function makeLink(ids: number[], name: string, report?: Report): Promise<{ path: string }> {
  const token = randomBytes(32).toString("base64url");
  await db.run("DELETE FROM invoice_links WHERE expires_at < now()");
  await db.run("INSERT INTO invoice_links (token_hash, invoice_ids, report, expires_at) VALUES ($1,$2,$3, now() + interval '10 minutes')", [sha(token), ids, report === undefined ? null : JSON.stringify(report)]);
  return { path: `/invoices/${token}/${name}` };
}
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export async function fileForLink(token: string): Promise<{ type: "pdf" | "csv" | "json"; body: Buffer | string }> {
  const link = await db.one("SELECT report FROM invoice_links WHERE token_hash=$1 AND expires_at > now()", [sha(token)]);
  if (link?.report) return link.report as Report;
  const rows = await db.many(
    `SELECT i.number, i.issued_at, i.data, i.irn, i.irn_date, i.irn_qr, ${EINVOICE_NEEDED} AS needs_irn
     FROM invoice_links l JOIN invoices i ON i.id = ANY(l.invoice_ids) LEFT JOIN vendor_orders vo ON vo.id=i.vendor_order_id LEFT JOIN vendors v ON v.id=vo.vendor_id CROSS JOIN settings s
     WHERE l.token_hash=$1 AND l.expires_at > now() ORDER BY i.vendor_order_id, i.seller='platform', i.id`, [sha(token)]);
  if (!rows.length) throw new ApiError(404, "link_expired", "This link has expired. Open the bill again from the app.");
  return { type: "pdf", body: await billsPdf(rows.map((r) => ({ number: r.number, issuedAt: r.issuedAt, bill: r.data as Bill,
    irn: r.irn ? { no: r.irn, date: r.irnDate, qr: r.irnQr } : r.needsIrn ? "waiting" : null }))) };
}

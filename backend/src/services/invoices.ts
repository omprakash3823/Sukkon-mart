import { createHash, randomBytes } from "node:crypto";
import { db, tx, type Db, type Row } from "../db.js";
import { ApiError, conflict, notFound } from "../lib/http.js";
import { financialYear, isGstin, isUt, shopState, splitTax, stateFromPincode } from "../lib/gst.js";
import { billsPdf } from "./invoicePdf.js";

export type BillLine = { name: string; code: string; qty: number; unit: string; price: number; gstBps: number | null; taxable: number; cgst: number; sgst: number; igst: number; total: number };
/** Everything printed on a bill, frozen when it is issued. */
export type Bill = {
  title: string; orderCode: string; orderedAt: string; note: string; codeLabel: "HSN" | "SAC";
  seller: { name: string; owner: string; address: string; gstin: string; fssai: string; state: string };
  buyer: { name: string; phone: string; address: string; state: string };
  tax: "none" | "cgst_sgst" | "cgst_utgst" | "igst";
  lines: BillLine[]; total: number;
  against?: string; reason?: string; // credit notes only
};

/** A GST-registered shop that charges tax, as opposed to an unregistered one or one under the composition scheme. */
export const chargesGst = (v: Row) => v.gstin !== "" && v.gstScheme === "regular";

async function nextNumber(t: Db, prefix: string): Promise<string> {
  const series = `${prefix}-${financialYear(new Date())}`;
  const { last } = (await t.one(
    "INSERT INTO invoice_counters (series, last) VALUES ($1, 1) ON CONFLICT (series) DO UPDATE SET last = invoice_counters.last + 1 RETURNING last", [series]))!;
  return `${series}-${last}`;
}
const insert = async (t: Db, voId: number, seller: string, kind: string, prefix: string, data: Bill) =>
  t.run("INSERT INTO invoices (vendor_order_id, seller, kind, number, data) VALUES ($1,$2,$3,$4,$5)", [voId, seller, kind, await nextNumber(t, prefix), JSON.stringify(data)]);

const taxKind = (from: string, to: string): Bill["tax"] => (from !== to ? "igst" : isUt(from) ? "cgst_utgst" : "cgst_sgst");
function titleOf(lines: BillLine[]) {
  const taxed = lines.some((l) => l.gstBps), exempt = lines.some((l) => !l.gstBps);
  return taxed && exempt ? "Invoice-cum-Bill of Supply" : taxed ? "Tax Invoice" : "Bill of Supply";
}

/**
 * Issues the bills of a dispatched shop order that don't exist yet. The caller holds the order lock.
 * Returns what is missing instead of throwing, because missing tax details must never stop a delivery.
 */
export async function issueBills(t: Db, voId: number): Promise<string | null> {
  const vo = (await t.one(
    `SELECT vo.*, o.address, o.created_at AS ordered_at, 'SM' || (100000 + o.id) AS code, o.created_at >= s.invoices_from AS billable
     FROM vendor_orders vo JOIN orders o ON o.id=vo.order_id CROSS JOIN settings s WHERE vo.id=$1`, [voId]))!;
  if (!["out_for_delivery", "delivered"].includes(vo.status)) return null;
  const have = new Set((await t.many("SELECT seller FROM invoices WHERE vendor_order_id=$1 AND kind='invoice'", [voId])).map((i) => i.seller));
  if (!vo.billable) return have.size ? null : "This order is from before bills were added, so it has no bill.";
  const to = vo.address, s = (await t.one("SELECT * FROM settings WHERE id=1"))!;
  const area = await t.one("SELECT state_code FROM delivery_areas WHERE pincode=$1", [to.pincode]);
  const place: string | null = area?.stateCode || stateFromPincode(to.pincode);
  const base = {
    orderCode: vo.code, orderedAt: new Date(vo.orderedAt).toISOString(), note: "",
    buyer: { name: to.recipient, phone: to.phone, address: [to.line1, to.landmark, to.city, to.pincode].filter(Boolean).join(", "), state: place ?? "" },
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
      }));
      await insert(t, voId, "shop", "invoice", `S${v.id}`, {
        ...base, codeLabel: "HSN", tax, lines, total: vo.subtotal,
        title: taxed ? titleOf(lines) : v.gstin ? "Bill of Supply" : "Bill",
        note: taxed ? "" : v.gstin ? "Composition taxable person, not eligible to collect tax on supplies." : "The seller is not registered under GST, so no GST is charged.",
        seller: { name: v.storeName, owner: v.ownerName, address: `${v.address}, ${v.pincode}`, gstin: v.gstin, fssai: v.fssai, state: state ?? "" },
      });
    }
  }
  if (!have.has("platform") && vo.deliveryShare > 0) {
    const gstin: string = s.businessGstin;
    if (gstin && s.deliveryGstBps == null) problems.push("Set the GST rate on delivery in Settings.");
    else if (gstin && !place) { if (!problems.includes(noPlace)) problems.push(noPlace); }
    else {
      const from = gstin.slice(0, 2), tax = gstin ? taxKind(from, place!) : "none", bps = gstin ? s.deliveryGstBps : null;
      const line: BillLine = {
        name: "Delivery charge", code: gstin ? s.deliverySac : "", qty: 1, unit: "", price: vo.deliveryShare, gstBps: bps,
        ...splitTax(vo.deliveryShare, bps ?? 0, tax === "igst"), total: vo.deliveryShare,
      };
      await insert(t, voId, "platform", "invoice", "D", {
        ...base, codeLabel: "SAC", tax, lines: [line], total: vo.deliveryShare, title: gstin ? titleOf([line]) : "Bill",
        note: gstin ? "" : "The seller is not registered under GST, so no GST is charged.",
        seller: { name: s.businessName || "Sukoon Mart", owner: "", address: s.businessAddress, gstin, fssai: "", state: from },
      });
    }
  }
  return problems.join(" ") || null;
}

/** Cancelling or refunding after dispatch: a bill is never deleted, a credit note reverses it. */
export async function creditBills(t: Db, voId: number, reason: string) {
  for (const i of await t.many("SELECT i.*, vo.vendor_id FROM invoices i JOIN vendor_orders vo ON vo.id=i.vendor_order_id WHERE vendor_order_id=$1 AND kind='invoice' ORDER BY i.id", [voId]))
    await insert(t, voId, i.seller, "credit_note", i.seller === "shop" ? `C${i.vendorId}` : "DC",
      { ...i.data, title: "Credit Note", against: `${i.number} dated ${dateOf(i.issuedAt)}`, reason });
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
  const token = randomBytes(32).toString("base64url");
  await db.run("DELETE FROM invoice_links WHERE expires_at < now()");
  await db.run("INSERT INTO invoice_links (token_hash, invoice_ids, expires_at) VALUES ($1,$2, now() + interval '10 minutes')", [sha(token), ids]);
  return { path: `/invoices/${token}/SM${100000 + orderId}.pdf` };
}
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export async function pdfForLink(token: string): Promise<Buffer> {
  const rows = await db.many(
    "SELECT i.number, i.issued_at, i.data FROM invoice_links l JOIN invoices i ON i.id = ANY(l.invoice_ids) WHERE l.token_hash=$1 AND l.expires_at > now() ORDER BY i.vendor_order_id, i.seller='platform', i.id", [sha(token)]);
  if (!rows.length) throw new ApiError(404, "link_expired", "This link has expired. Open the bill again from the app.");
  return billsPdf(rows.map((r) => ({ number: r.number, issuedAt: r.issuedAt, bill: r.data as Bill })));
}

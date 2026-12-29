import { db, tx, type Row } from "../db.js";
import { badRequest } from "../lib/http.js";
import { isTcsGstin, STATES, stateFromPincode } from "../lib/gst.js";
import { gstReport, IST_MONTH } from "./gstReports.js";
import { type Bill, type BillLine, chargesGst, EINVOICE_NEEDED } from "./invoices.js";

/**
 * Files for the GST portals. The app never logs in there: the owner uploads the file and signs the return.
 * Formats: GSTR-1, GSTR-3B and GSTR-8 returns JSON, and e-invoice schema INV-01 version 1.1.
 */
const rs = (paise: number) => paise / 100;
/** Indian calendar date, day first. */
const day = (d: Date | string, sep: string) => new Date(new Date(d).getTime() + 330 * 60_000).toISOString().slice(0, 10).split("-").reverse().join(sep);
const fp = (month: string) => month.slice(5) + month.slice(0, 4);
const isService = (code: string) => code.startsWith("99");
type Amounts = { taxable: number; cgst: number; sgst: number; igst: number };
const AMOUNTS = ["taxable", "cgst", "sgst", "igst"] as const;
const isZero = (a: Amounts) => AMOUNTS.every((k) => a[k] === 0);
/** Adds to the entry under `key`, creating it first if needed. */
function addTo<T>(map: Map<string, T & Amounts>, key: string, start: T, l: Amounts, sign: number) {
  if (!map.has(key)) map.set(key, { ...start, taxable: 0, cgst: 0, sgst: 0, igst: 0 });
  const to = map.get(key)!;
  for (const k of AMOUNTS) (to as Amounts)[k] += sign * l[k];
  return to;
}
const taxed = (l: BillLine) => !!l.gstBps;
const inter = (b: Bill) => b.tax === "igst";
/** GSTR-1 lists one line per tax rate, and only the taxes that apply. */
function itemsOf(b: Bill) {
  const rates = new Map<string, { rt: number } & Amounts>();
  for (const l of b.lines) if (taxed(l)) addTo(rates, String(l.gstBps), { rt: rs(l.gstBps!) }, l, 1);
  return [...rates.values()].map((r, i) => ({ num: i + 1, itm_det: { rt: r.rt, txval: rs(r.taxable), ...(inter(b) ? { iamt: rs(r.igst) } : { camt: rs(r.cgst), samt: rs(r.sgst) }), csamt: 0 } }));
}
function group<T>(rows: [string, T][]): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const [k, v] of rows) m.set(k, [...(m.get(k) ?? []), v]);
  return [...m];
}
/** Bills to consumers in other states above this value are listed one by one. */
const LARGE_B2C = 100_000_00;

/** Finds the GSTIN a return is for, and its taxed bills and credit notes of the month. */
async function billsForReturn(month: string, seller: "mine" | "all" | number) {
  if (seller === "all") throw badRequest("one_seller", "A return is for one GSTIN. Choose your own filing or one shop.");
  const s = (await db.one("SELECT business_gstin, tcs_gstin FROM settings WHERE id=1"))!;
  const v = seller === "mine" ? await db.one("SELECT * FROM vendors WHERE is_platform_store") : await db.one("SELECT * FROM vendors WHERE id=$1", [seller]);
  const gstin: string = seller === "mine" && s.businessGstin ? s.businessGstin : v?.gstin ?? "";
  if (!gstin) throw badRequest("no_gstin", seller === "mine" ? "Fill in your GSTIN in Settings first" : "This shop has no GSTIN, so it files no GST return");
  if (gstin !== s.businessGstin && !chargesGst(v!)) throw badRequest("composition", "A shop under the composition scheme files CMP-08 and GSTR-4, not this return");
  const rows = await db.many(
    `SELECT i.id, i.number, i.kind, i.seller, i.issued_at, i.data, o.data AS original,
       EXISTS (SELECT 1 FROM tcs_entries e WHERE e.vendor_order_id=i.vendor_order_id) AS tcs
     FROM invoices i LEFT JOIN invoices o ON i.kind='credit_note' AND o.vendor_order_id=i.vendor_order_id AND o.seller=i.seller AND o.kind='invoice'
     WHERE i.data->'seller'->>'gstin'=$1 AND i.data->>'tax'<>'none' AND ${IST_MONTH("i.issued_at")}=$2 ORDER BY i.id`, [gstin, month]);
  const { missing } = await gstReport(month, seller);
  return { gstin, tcsGstin: s.tcsGstin as string, rows, notes: [
    !rows.length && "There are no bills in this month.",
    missing.length && `${missing.length} dispatched order(s) have no bill yet and are not in the file: ${missing.slice(0, 5).join(", ")}.`,
  ].filter(Boolean) as string[] };
}

export async function gstr1(month: string, seller: "mine" | "all" | number) {
  const { gstin, tcsGstin, rows, notes } = await billsForReturn(month, seller);

  const b2b: [string, object][] = [], b2cl: [string, object][] = [], cdnr: [string, object][] = [], cdnur: object[] = [];
  const b2cs = new Map<string, { pos: string; rt: number; inter: boolean } & Amounts>(), nil = new Map<string, Amounts>();
  const hsn = { b2b: new Map<string, { code: string; rt: number; qty: number } & Amounts>(), b2c: new Map<string, { code: string; rt: number; qty: number } & Amounts>() };
  const viaPlatform: Amounts = { taxable: 0, cgst: 0, sgst: 0, igst: 0 };
  for (const r of rows) {
    const b = r.data as Bill, credit = r.kind === "credit_note", sign = credit ? -1 : 1, to = b.buyer.gstin ?? "", pos = b.buyer.state;
    const items = itemsOf(b), val = rs(b.total), date = day(r.issuedAt, "-");
    const large = !to && inter(b) && ((r.original as Bill | null)?.total ?? b.total) > LARGE_B2C;
    for (const l of b.lines) {
      const h = addTo(hsn[to ? "b2b" : "b2c"], `${l.code}|${l.gstBps}`, { code: l.code, rt: rs(l.gstBps ?? 0), qty: 0 }, l, sign);
      if (!isService(l.code)) h.qty += sign * l.qty;
      if (r.tcs && r.seller === "shop" && taxed(l)) for (const k of AMOUNTS) viaPlatform[k] += sign * l[k];
      if (!taxed(l)) addTo(nil, `${inter(b) ? "INTR" : "INTRA"}${to ? "B2B" : "B2C"}`, {}, l, sign);
      else if (!to && !large) addTo(b2cs, `${pos}|${l.gstBps}`, { pos, rt: rs(l.gstBps!), inter: inter(b) }, l, sign);
    }
    if (!items.length) continue;
    const note = { ntty: "C", nt_num: r.number, nt_dt: date, val, pos, itms: items };
    if (to && !credit) b2b.push([to, { inum: r.number, idt: date, val, pos, rchrg: "N", inv_typ: "R", itms: items }]);
    else if (to) cdnr.push([to, { ...note, rchrg: "N", inv_typ: "R" }]);
    else if (large && !credit) b2cl.push([pos, { inum: r.number, idt: date, val, itms: items }]);
    else if (large) cdnur.push({ ...note, typ: "B2CL" });
  }
  const summary = (m: (typeof hsn)["b2b"]) => [...m.values()].filter((h) => !isZero(h) || h.qty).map((h, i) => ({
    num: i + 1, hsn_sc: h.code, uqc: isService(h.code) ? "NA" : "NOS", qty: h.qty, rt: h.rt, txval: rs(h.taxable), iamt: rs(h.igst), camt: rs(h.cgst), samt: rs(h.sgst), csamt: 0 }));
  // Numbers used, one range per unbroken run of a series such as S3-2627-.
  const series = (kind: string) => {
    const runs: { from: string; to: string; prefix: string; last: number; totnum: number }[] = [];
    for (const r of rows.filter((x) => x.kind === kind)) {
      const [, prefix, n] = /^(.*-)(\d+)$/.exec(r.number)!, run = runs.find((x) => x.prefix === prefix && x.last === Number(n) - 1);
      if (run) { run.to = r.number; run.last++; run.totnum++; } else runs.push({ from: r.number, to: r.number, prefix: prefix!, last: Number(n), totnum: 1 });
    }
    return runs.map((x, i) => ({ num: i + 1, from: x.from, to: x.to, totnum: x.totnum, cancel: 0, net_issue: x.totnum }));
  };
  const docs = ([[1, "invoice"], [5, "credit_note"]] as const).map(([doc_num, kind]) => ({ doc_num, docs: series(kind) })).filter((d) => d.docs.length);
  const hsnOut = { hsn_b2b: summary(hsn.b2b), hsn_b2c: summary(hsn.b2c) };
  const b2csOut = [...b2cs.values()].filter((x) => !isZero(x)).map((x) => ({
    sply_ty: x.inter ? "INTER" : "INTRA", typ: "OE", pos: x.pos, rt: x.rt, txval: rs(x.taxable), ...(x.inter ? { iamt: rs(x.igst) } : { camt: rs(x.cgst), samt: rs(x.sgst) }), csamt: 0 }));
  const nilOut = [...nil].filter(([, x]) => x.taxable).map(([sply_ty, x]) => ({ sply_ty, expt_amt: rs(x.taxable), nil_amt: 0, ngsup_amt: 0 }));
  const file = {
    gstin, fp: fp(month),
    ...(b2b.length && { b2b: group(b2b).map(([ctin, inv]) => ({ ctin, inv })) }),
    ...(b2cl.length && { b2cl: group(b2cl).map(([pos, inv]) => ({ pos, inv })) }),
    ...(b2csOut.length && { b2cs: b2csOut }),
    ...(cdnr.length && { cdnr: group(cdnr).map(([ctin, nt]) => ({ ctin, nt })) }),
    ...(cdnur.length && { cdnur }),
    ...(nilOut.length && { nil: { inv: nilOut } }),
    ...((hsnOut.hsn_b2b.length || hsnOut.hsn_b2c.length) && { hsn: Object.fromEntries(Object.entries(hsnOut).filter(([, x]) => x.length)) }),
    ...(docs.length && { doc_issue: { doc_det: docs } }),
    ...(tcsGstin && !isZero(viaPlatform) && { supeco: { clttx: [{ etin: tcsGstin, suppval: rs(viaPlatform.taxable), igst: rs(viaPlatform.igst), cgst: rs(viaPlatform.cgst), sgst: rs(viaPlatform.sgst), cess: 0 }] } }),
  };
  return { name: `GSTR1-${gstin}-${fp(month)}.json`, file, notes };
}

type Tax = { igst: number; cgst: number; sgst: number };
/** `credit` is GST paid on purchases, which this app does not know: the owner copies it from GSTR-2B. `giveBack` is the part that may not be claimed. */
export async function gstr3b(month: string, seller: "mine" | "all" | number, credit: Tax, giveBack: Tax) {
  const { gstin, rows, notes } = await billsForReturn(month, seller);
  const sales: Amounts = { taxable: 0, cgst: 0, sgst: 0, igst: 0 }, otherStates = new Map<string, { pos: string } & Amounts>();
  let exempt = 0;
  for (const r of rows) {
    const b = r.data as Bill, sign = r.kind === "credit_note" ? -1 : 1;
    for (const l of b.lines) {
      if (!taxed(l)) { exempt += sign * l.taxable; continue; }
      for (const k of AMOUNTS) sales[k] += sign * l[k];
      if (inter(b) && !b.buyer.gstin) addTo(otherStates, b.buyer.state, { pos: b.buyer.state }, l, sign);
    }
  }
  const net: Tax = { igst: credit.igst - giveBack.igst, cgst: credit.cgst - giveBack.cgst, sgst: credit.sgst - giveBack.sgst };
  if (Math.min(net.igst, net.cgst, net.sgst) < 0) throw badRequest("give_back", "The credit to give back cannot be more than the credit itself");
  const amounts = (t: Tax) => ({ iamt: rs(t.igst), camt: rs(t.cgst), samt: rs(t.sgst), csamt: 0 }), none: Tax = { igst: 0, cgst: 0, sgst: 0 };
  const file = {
    gstin, ret_period: fp(month),
    sup_details: {
      osup_det: { txval: rs(sales.taxable), ...amounts(sales) }, osup_zero: { txval: 0, iamt: 0, csamt: 0 }, osup_nil_exmp: { txval: rs(exempt) },
      isup_rev: { txval: 0, ...amounts(none) }, osup_nongst: { txval: 0 },
    },
    inter_sup: { unreg_details: [...otherStates.values()].filter((x) => !isZero(x)).map((x) => ({ pos: x.pos, txval: rs(x.taxable), iamt: rs(x.igst) })), comp_details: [], uin_details: [] },
    eco_dtls: { eco_sup: { txval: 0, ...amounts(none) }, eco_reg_sup: { txval: 0 } }, // only for services such as taxis and restaurants
    itc_elg: {
      itc_avl: ["IMPG", "IMPS", "ISRC", "ISD", "OTH"].map((ty) => ({ ty, ...amounts(ty === "OTH" ? credit : none) })),
      itc_rev: [{ ty: "RUL", ...amounts(giveBack) }, { ty: "OTH", ...amounts(none) }],
      itc_net: amounts(net),
      itc_inelg: [{ ty: "RUL", ...amounts(none) }, { ty: "OTH", ...amounts(none) }],
    },
    inward_sup: { isup_details: [{ ty: "GST", inter: 0, intra: 0 }, { ty: "NONGST", inter: 0, intra: 0 }] },
    intr_ltfee: { intr_details: amounts(none) },
  };
  const line = (t: Tax) => `IGST ₹${rs(t.igst).toFixed(2)}, CGST ₹${rs(t.cgst).toFixed(2)}, SGST/UTGST ₹${rs(t.sgst).toFixed(2)}`;
  return { name: `GSTR3B-${gstin}-${fp(month)}.json`, file, notes: [...notes,
    `GST on sales: ${line(sales)}.`, `Credit claimed: ${line(net)}.`,
    exempt > 0 && giveBack.igst + giveBack.cgst + giveBack.sgst === 0 && credit.igst + credit.cgst + credit.sgst > 0 && "You also sold 0% goods. Part of the credit usually has to be given back for those (Rule 42). Ask your CA.",
    "File GSTR-1 first. The portal fills in and locks the sales figures from it, and they should match the ones above.",
    "Not in this file: purchases with reverse charge, purchases without GST, interest and late fees. Add those on the portal.",
  ].filter(Boolean) as string[] };
}

export async function gstr8(month: string) {
  const s = (await db.one("SELECT tcs_gstin FROM settings WHERE id=1"))!;
  if (!s.tcsGstin) throw badRequest("no_tcs_gstin", "Fill in your TCS GSTIN in Settings first");
  const rows = await db.many(
    `SELECT e.seller_no, e.registered, CASE WHEN e.registered THEN e.place END AS pos, max(v.store_name) AS name,
       coalesce(sum(e.value) FILTER (WHERE e.value>0 AND o.buyer_gstin<>''),0) AS sup_r, coalesce(-sum(e.value) FILTER (WHERE e.value<0 AND o.buyer_gstin<>''),0) AS ret_r,
       coalesce(sum(e.value) FILTER (WHERE e.value>0 AND o.buyer_gstin=''),0) AS sup_u, coalesce(-sum(e.value) FILTER (WHERE e.value<0 AND o.buyer_gstin=''),0) AS ret_u,
       sum(e.value) AS net, sum(e.cgst) AS cgst, sum(e.sgst) AS sgst, sum(e.igst) AS igst
     FROM tcs_entries e JOIN vendors v ON v.id=e.vendor_id JOIN vendor_orders vo ON vo.id=e.vendor_order_id JOIN orders o ON o.id=vo.order_id
     WHERE ${IST_MONTH("e.created_at")}=$1 GROUP BY 1,2,3 ORDER BY 1,3`, [month]);
  const notes: string[] = [];
  const good = rows.filter((r) => {
    const why = r.registered && Math.min(r.cgst, r.sgst, r.igst) < 0 ? "more was returned than sold, and the portal takes no negative tax"
      : !r.registered && !/^\d{12}ES[0-9A-Z]$/.test(r.sellerNo) ? `the enrolment number ${r.sellerNo} is not in the portal's format (12 digits, ES, 1 character)` : "";
    if (why) notes.push(`Left out ${r.name}: ${why}. Enter it by hand with your CA.`);
    return !why;
  });
  const tcs = good.filter((r) => r.registered).map((r) => ({
    stin: r.sellerNo, pos: r.pos, supR: rs(r.supR), retsupR: rs(r.retR), supU: rs(r.supU), retsupU: rs(r.retU), amt: rs(r.net), camt: rs(r.cgst), samt: rs(r.sgst), iamt: rs(r.igst), flag: "A" }));
  const urd = good.filter((r) => !r.registered).map((r) => ({ eid: r.sellerNo, grsval: rs(r.supR + r.supU), supret: rs(r.retR + r.retU), amt: rs(r.net), flag: "A" }));
  if (!tcs.length && !urd.length) throw badRequest("empty", ["Nothing to report in this month.", ...notes].join(" "));
  return { name: `GSTR8-${s.tcsGstin}-${fp(month)}.json`, file: { gstin: s.tcsGstin, fp: fp(month), ...(tcs.length && { tcs }), ...(urd.length && { urd }) }, notes };
}

/* ---------- e-invoices ---------- */
/** Splits a typed address the way the portal wants it. */
function place(text: string, state: string) {
  const pin = text.match(/\b[1-9]\d{5}\b/g)?.at(-1), clean = text.replace(pin ?? "\0", "").replace(/["\\\r\n]+/g, " ");
  const parts = clean.split(",").map((p) => p.trim()).filter(Boolean), line = parts.join(", "), city = parts.length > 1 ? parts.at(-1)! : "";
  return { Addr1: line.slice(0, 100), ...(line.length > 102 && { Addr2: line.slice(100, 200) }), Loc: city.length >= 3 && city.length <= 50 ? city : STATES[state] ?? "", ...(pin && { Pin: Number(pin) }), Stcd: state };
}
function einvoice(r: Row, tcsGstin: string): { doc?: object; problem?: string } {
  const b = r.data as Bill, buyer = b.buyer.gstin!, name = (n: string) => n.replace(/["\\]/g, " ").trim().slice(0, 100);
  const from = place(b.seller.address, b.seller.state), to = place(b.buyer.address, buyer.slice(0, 2)), ship = b.shipTo && place(b.shipTo.address, b.shipTo.state);
  const wrongPin = (p: { Pin?: number; Stcd: string }) => { const st = p.Pin && stateFromPincode(String(p.Pin)); return st && st !== p.Stcd; };
  const short = b.lines.filter((l) => l.code.length < 6).map((l) => l.name);
  const problem = buyer === b.seller.gstin ? "Buyer and seller have the same GSTIN"
    : !from.Pin ? "The seller's address has no pincode"
    : wrongPin(from) ? "The seller's pincode is not in the state of its GSTIN"
    : wrongPin(to) ? "The buyer's pincode is not in the state of its GSTIN"
    : from.Addr1.length < 3 || to.Addr1.length < 3 || Math.min(b.seller.name.length, b.buyer.name.length) < 3 ? "A name or address is shorter than 3 letters"
    : short.length ? `HSN needs at least 6 digits: ${short.join(", ")}` : "";
  if (problem) return { problem };
  const sum = (k: (typeof AMOUNTS)[number]) => rs(b.lines.reduce((a, l) => a + l[k], 0));
  return { doc: {
    Version: "1.1",
    TranDtls: { TaxSch: "GST", SupTyp: "B2B", RegRev: "N", ...(r.viaPlatform && isTcsGstin(tcsGstin) && { EcmGstin: tcsGstin }), IgstOnIntra: "N" },
    DocDtls: { Typ: r.kind === "invoice" ? "INV" : "CRN", No: r.number, Dt: day(r.issuedAt, "/") },
    SellerDtls: { Gstin: b.seller.gstin, LglNm: name(b.seller.name), ...from },
    BuyerDtls: { Gstin: buyer, LglNm: name(b.buyer.name), Pos: b.buyer.state, ...to },
    ...(ship?.Pin && r.seller === "shop" && ship.Addr1.length >= 3 && b.shipTo!.name.length >= 3 && { ShipDtls: { LglNm: name(b.shipTo!.name), ...ship } }),
    ItemList: b.lines.map((l, i) => ({
      SlNo: String(i + 1), PrdDesc: name(l.unit ? `${l.name} (${l.unit})` : l.name), IsServc: isService(l.code) ? "Y" : "N", HsnCd: l.code, Qty: l.qty, Unit: isService(l.code) ? "OTH" : "NOS",
      UnitPrice: Math.round((l.taxable / l.qty) * 10) / 1000, TotAmt: rs(l.taxable), Discount: 0, AssAmt: rs(l.taxable), GstRt: rs(l.gstBps ?? 0),
      IgstAmt: rs(l.igst), CgstAmt: rs(l.cgst), SgstAmt: rs(l.sgst), CesRt: 0, CesAmt: 0, CesNonAdvlAmt: 0, OthChrg: 0, TotItemVal: rs(l.total) })),
    ValDtls: { AssVal: sum("taxable"), CgstVal: sum("cgst"), SgstVal: sum("sgst"), IgstVal: sum("igst"), CesVal: 0, TotInvVal: rs(b.total) },
    ...(r.originalNumber && { RefDtls: { PrecDocDtls: [{ InvNo: r.originalNumber, InvDt: day(r.originalDate, "/") }] } }),
  } };
}
const waiting = async () => {
  const s = (await db.one("SELECT tcs_gstin FROM settings WHERE id=1"))!;
  const rows = await db.many(
    `SELECT i.*, o.number AS original_number, o.issued_at AS original_date, i.seller='shop' AND NOT v.is_platform_store AS via_platform
     FROM invoices i LEFT JOIN vendor_orders vo ON vo.id=i.vendor_order_id LEFT JOIN vendors v ON v.id=vo.vendor_id CROSS JOIN settings s
     LEFT JOIN invoices o ON i.kind='credit_note' AND o.vendor_order_id=i.vendor_order_id AND o.seller=i.seller AND o.kind='invoice'
     WHERE i.irn IS NULL AND ${EINVOICE_NEEDED} ORDER BY i.id LIMIT 500`);
  return rows.map((r) => ({ r, b: r.data as Bill, ...einvoice(r, s.tcsGstin) }));
};
/** Bills to businesses that still need a number from the e-invoice portal, for the admin page. */
export const einvoicesWaiting = async () => (await waiting()).map(({ r, b, problem }) => ({
  number: r.number, date: day(r.issuedAt, "/"), sellerName: b.seller.name, sellerGstin: b.seller.gstin, buyerName: b.buyer.name, total: b.total, problem: problem ?? "" }));
/** The portal works per GSTIN, so each seller gets its own file. */
export async function einvoiceFile(gstin: string) {
  const docs = (await waiting()).filter((x) => x.b.seller.gstin === gstin && x.doc).map((x) => x.doc);
  if (!docs.length) throw badRequest("empty", "No e-invoice is ready for this GSTIN");
  return { name: `einvoice-${gstin}.json`, file: docs };
}

/** Saves what the portal returned. Each signed QR code says itself which bill it is for, and must match that bill. */
export async function saveIrns(codes: string[]) {
  const problems: string[] = [];
  let saved = 0;
  for (const qr of codes) {
    let d: Record<string, unknown>;
    try { d = JSON.parse(JSON.parse(Buffer.from(qr.split(".")[1]!, "base64url").toString()).data); } catch { problems.push("One code could not be read"); continue; }
    if (!d || typeof d !== "object" || typeof d.DocNo !== "string") { problems.push("One code is not from an e-invoice"); continue; }
    await tx(async (t) => {
      const i = await t.one("SELECT * FROM invoices WHERE number=$1 FOR UPDATE", [d.DocNo]), b = i?.data as Bill | undefined;
      const matches = i && b && b.seller.gstin === d.SellerGstin && b.buyer.gstin === d.BuyerGstin && (i.kind === "invoice" ? "INV" : "CRN") === d.DocTyp
        && Math.abs(Number(d.TotInvVal) * 100 - b.total) < 100 && typeof d.Irn === "string" && /^[0-9a-f]{64}$/i.test(d.Irn);
      if (!matches) problems.push(`${d.DocNo}: does not match a bill here`);
      else if (i.irn && i.irn !== d.Irn) problems.push(`${d.DocNo}: already has another number`);
      else if (await t.one("SELECT 1 FROM invoices WHERE irn=$1 AND id<>$2", [d.Irn, i.id])) problems.push(`${d.DocNo}: this number belongs to another bill`);
      else { await t.run("UPDATE invoices SET irn=$2, irn_date=$3, irn_qr=$4 WHERE id=$1", [i.id, d.Irn, String(d.IrnDt ?? "").slice(0, 19), qr]); saved++; }
    });
  }
  return { saved, problems };
}

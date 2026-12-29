import { z } from "zod";
import { db, type Row } from "../db.js";
import { badRequest, f, notFound } from "../lib/http.js";
import { chargesGst } from "./invoices.js";

const base = z.object({
  categoryId: z.number({ error: "Choose a category" }).int().positive(), name: f.text("Product name"), description: f.optText(2000), unit: f.text("Unit / size", 40),
  mrp: f.paise.min(1, "MRP is required"), price: f.paise.min(1, "Selling price is required"),
  stock: z.number().int().min(0).max(1_000_000), imageUrl: f.image, isActive: z.boolean().default(true),
  // Left out by older apps, which then keep the saved values.
  hsn: z.string().trim().regex(/^(\d{4}|\d{6}|\d{8})?$/, "HSN code must have 4, 6 or 8 digits").optional(), gstBps: f.bps.nullish(),
});
export const productBody = base.refine((p) => p.price <= p.mrp, "Selling price cannot be more than MRP");

const values = (p: z.infer<typeof productBody>) =>
  [p.categoryId, p.name, p.description, p.unit, p.mrp, p.price, p.stock, p.imageUrl ?? null, p.isActive, p.hsn ?? null, p.gstBps ?? null];
export const VENDOR_PRODUCT = "id, vendor_id, category_id, name, description, unit, mrp, price, stock, image_url, is_active, is_blocked, hsn, gst_bps";
const assertCategory = async (id: number) => {
  if (!(await db.one("SELECT 1 FROM categories WHERE id=$1", [id]))) throw badRequest("category", "Choose a valid category");
};

/** A shop that charges GST can't print a bill without these, so ask when the product is saved. */
async function assertTax(vendorId: number, p: z.infer<typeof productBody>, old?: Row) {
  const { gstRates, ...v } = (await db.one("SELECT v.gstin, v.gst_scheme, s.gst_rates FROM vendors v CROSS JOIN settings s WHERE v.id=$1", [vendorId]))!;
  if (p.gstBps != null && p.gstBps !== old?.gstBps && !gstRates.includes(p.gstBps)) throw badRequest("gst_rate", `Choose a GST rate from: ${gstRates.map((r: number) => `${r / 100}%`).join(", ")}`);
  if (chargesGst(v) && (!(p.hsn ?? old?.hsn) || (p.gstBps ?? old?.gstBps) == null)) throw badRequest("gst_details", "Your shop has a GSTIN, so each product needs its HSN code and GST rate");
}

export async function createProduct(vendorId: number, p: z.infer<typeof productBody>): Promise<Row> {
  await assertCategory(p.categoryId);
  await assertTax(vendorId, p);
  return (await db.one(
    `INSERT INTO products (category_id, name, description, unit, mrp, price, stock, image_url, is_active, hsn, gst_bps, vendor_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,coalesce($10,''),$11,$12) RETURNING ${VENDOR_PRODUCT}`, [...values(p), vendorId]))!;
}
/** `vendorId` null means the admin is editing. */
export async function updateProduct(id: number, vendorId: number | null, p: z.infer<typeof productBody>): Promise<Row> {
  await assertCategory(p.categoryId);
  const old = await db.one("SELECT vendor_id, hsn, gst_bps FROM products WHERE id=$1 AND ($2::int IS NULL OR vendor_id=$2) AND NOT is_deleted", [id, vendorId]);
  if (!old) throw notFound("Product");
  await assertTax(old.vendorId, p, old);
  const row = await db.one(
    `UPDATE products SET category_id=$1, name=$2, description=$3, unit=$4, mrp=$5, price=$6, stock=$7, image_url=$8, is_active=$9, hsn=coalesce($10,hsn), gst_bps=coalesce($11,gst_bps), updated_at=now()
     WHERE id=$12 AND ($13::int IS NULL OR vendor_id=$13) AND NOT is_deleted RETURNING ${VENDOR_PRODUCT}`, [...values(p), id, vendorId]);
  if (!row) throw notFound("Product");
  return row;
}
export async function deleteProduct(id: number, vendorId: number | null) {
  if (!(await db.run("UPDATE products SET is_deleted=true, updated_at=now() WHERE id=$1 AND ($2::int IS NULL OR vendor_id=$2) AND NOT is_deleted", [id, vendorId])))
    throw notFound("Product");
}

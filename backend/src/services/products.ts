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
  manufacturer: z.string().trim().max(300).optional(), originCountry: z.string().trim().max(60).optional(), shelfLife: z.string().trim().max(80).optional(), foodType: z.enum(["", "veg", "nonveg"]).optional(),
  expiresOn: z.string().refine((s) => s === "" || (/^20\d\d-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00Z`)) && new Date(`${s}T00:00Z`).toISOString().startsWith(s)), "Enter a valid use-by date").optional(), // "" = none
});
export const productBody = base.refine((p) => p.price <= p.mrp, "Selling price cannot be more than MRP");

const values = (p: z.infer<typeof productBody>) =>
  [p.categoryId, p.name, p.description, p.unit, p.mrp, p.price, p.stock, p.imageUrl ?? null, p.isActive, p.hsn ?? null, p.gstBps ?? null,
    p.manufacturer ?? null, p.originCountry ?? null, p.shelfLife ?? null, p.foodType ?? null, p.expiresOn ?? null];
export const VENDOR_PRODUCT = `id, vendor_id, category_id, name, description, unit, mrp, price, stock, image_url, is_active, is_blocked, hsn, gst_bps,
  manufacturer, origin_country, shelf_life, food_type, to_char(expires_on, 'YYYY-MM-DD') AS expires_on`;
/** Selling food without an FSSAI number is not allowed, so it is asked for when a food product is saved. */
async function assertCategory(id: number, vendorId: number) {
  const c = await db.one("SELECT c.is_food, v.fssai FROM categories c CROSS JOIN vendors v WHERE c.id=$1 AND v.id=$2", [id, vendorId]);
  if (!c) throw badRequest("category", "Choose a valid category");
  if (c.isFood && !c.fssai) throw badRequest("fssai_missing", "To sell food, first add the shop's 14-digit FSSAI number under My shop > Edit shop details");
}

/** A shop that charges GST can't print a bill without these, so ask when the product is saved. */
async function assertTax(vendorId: number, p: z.infer<typeof productBody>, old?: Row) {
  const { gstRates, ...v } = (await db.one("SELECT v.gstin, v.gst_scheme, s.gst_rates FROM vendors v CROSS JOIN settings s WHERE v.id=$1", [vendorId]))!;
  if (p.gstBps != null && p.gstBps !== old?.gstBps && !gstRates.includes(p.gstBps)) throw badRequest("gst_rate", `Choose a GST rate from: ${gstRates.map((r: number) => `${r / 100}%`).join(", ")}`);
  if (chargesGst(v) && (!(p.hsn ?? old?.hsn) || (p.gstBps ?? old?.gstBps) == null)) throw badRequest("gst_details", "Your shop has a GSTIN, so each product needs its HSN code and GST rate");
}

export async function createProduct(vendorId: number, p: z.infer<typeof productBody>): Promise<Row> {
  await assertCategory(p.categoryId, vendorId);
  await assertTax(vendorId, p);
  return (await db.one(
    `INSERT INTO products (category_id, name, description, unit, mrp, price, stock, image_url, is_active, hsn, gst_bps, manufacturer, origin_country, shelf_life, food_type, expires_on, vendor_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,coalesce($10,''),$11,coalesce($12,''),coalesce($13,''),coalesce($14,''),coalesce($15,''),nullif($16,'')::date,$17) RETURNING ${VENDOR_PRODUCT}`, [...values(p), vendorId]))!;
}
/** `vendorId` null means the admin is editing. */
export async function updateProduct(id: number, vendorId: number | null, p: z.infer<typeof productBody>): Promise<Row> {
  const old = await db.one("SELECT vendor_id, hsn, gst_bps FROM products WHERE id=$1 AND ($2::int IS NULL OR vendor_id=$2) AND NOT is_deleted", [id, vendorId]);
  if (!old) throw notFound("Product");
  await assertCategory(p.categoryId, old.vendorId);
  await assertTax(old.vendorId, p, old);
  const row = await db.one(
    `UPDATE products SET category_id=$1, name=$2, description=$3, unit=$4, mrp=$5, price=$6, stock=$7, image_url=$8, is_active=$9, hsn=coalesce($10,hsn), gst_bps=coalesce($11,gst_bps),
       manufacturer=coalesce($12,manufacturer), origin_country=coalesce($13,origin_country), shelf_life=coalesce($14,shelf_life), food_type=coalesce($15,food_type),
       expires_on=CASE WHEN $16::text IS NULL THEN expires_on ELSE nullif($16,'')::date END, updated_at=now()
     WHERE id=$17 AND ($18::int IS NULL OR vendor_id=$18) AND NOT is_deleted RETURNING ${VENDOR_PRODUCT}`, [...values(p), id, vendorId]);
  if (!row) throw notFound("Product");
  return row;
}
export async function deleteProduct(id: number, vendorId: number | null) {
  if (!(await db.run("UPDATE products SET is_deleted=true, updated_at=now() WHERE id=$1 AND ($2::int IS NULL OR vendor_id=$2) AND NOT is_deleted", [id, vendorId])))
    throw notFound("Product");
}

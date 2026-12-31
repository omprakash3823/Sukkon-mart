import { z } from "zod";
import { db, tx, type Db, type Row } from "../db.js";
import { badRequest, conflict, f, notFound } from "../lib/http.js";
import { chargesGst } from "./invoices.js";

const base = z.object({
  categoryId: z.number({ error: "Choose a category" }).int().positive(), name: f.text("Product name"), description: f.optText(2000), unit: f.text("Unit / size", 40),
  mrp: f.paise.min(1, "MRP is required"), price: f.paise.min(1, "Selling price is required"),
  stock: z.number().int().min(0).max(1_000_000), imageUrl: f.image, isActive: z.boolean().default(true),
  // Left out by older apps, which then keep the saved values.
  hsn: z.string().trim().regex(/^(\d{4}|\d{6}|\d{8})?$/, "HSN code must have 4, 6 or 8 digits").optional(), gstBps: f.bps.nullish(),
  manufacturer: z.string().trim().max(300).optional(), originCountry: z.string().trim().max(60).optional(), shelfLife: z.string().trim().max(80).optional(), foodType: z.enum(["", "veg", "nonveg"]).optional(),
  expiresOn: z.union([z.literal(""), f.day], { error: "Enter a valid use-by date" }).optional(), // "" = none
  color: z.string().trim().max(40).optional(), brand: z.string().trim().max(60).optional(), images: z.array(z.string().regex(/^\/(uploads|seed)\/[\w.\-]+$/, "Invalid image")).max(6, "Add at most 6 more photos").optional(),
  costPrice: f.paise.nullish(), maxPerCustomer: z.number().int().min(1, "The limit must be at least 1").max(50, "The limit can be at most 50").nullish(), // null = empty
});
export const productBody = base.refine((p) => p.price <= p.mrp, "Selling price cannot be more than MRP");

/** Another size or colour of a product that exists already. */
export const newProductBody = base.extend({ groupId: z.number().int().positive().nullish() }).refine((p) => p.price <= p.mrp, "Selling price cannot be more than MRP");
export type ProductBody = z.infer<typeof productBody>;

const values = (p: ProductBody) =>
  [p.categoryId, p.name, p.description, p.unit, p.mrp, p.price, p.stock, p.imageUrl ?? null, p.isActive, p.hsn ?? null, p.gstBps ?? null,
    p.manufacturer ?? null, p.originCountry ?? null, p.shelfLife ?? null, p.foodType ?? null, p.expiresOn ?? null, p.color ?? null, p.brand ?? null, p.images ?? null];
/** Left out keeps what is saved, null empties it. */
const mine = (p: ProductBody) => [p.costPrice !== undefined, p.costPrice ?? null, p.maxPerCustomer !== undefined, p.maxPerCustomer ?? null];
export const VENDOR_PRODUCT = `id, vendor_id, category_id, name, description, unit, mrp, price, stock, image_url, is_active, is_blocked, hsn, gst_bps,
  manufacturer, origin_country, shelf_life, food_type, to_char(expires_on, 'YYYY-MM-DD') AS expires_on, group_id, color, brand, images, rating_avg, rating_count, cost_price, max_per_customer`;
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

/** The same size and colour twice in one product would be impossible to tell apart. */
async function assertNewOption(t: Db, groupId: number, p: ProductBody, self: number) {
  if (await t.one("SELECT 1 FROM products WHERE group_id=$1 AND id<>$2 AND NOT is_deleted AND lower(color)=lower($3) AND lower(unit)=lower($4)", [groupId, self, p.color ?? "", p.unit]))
    throw conflict("option_exists", `${[p.color, p.unit].filter(Boolean).join(", ")} was already added to this product`);
}
/** What all sizes and colours have in common follows the one that was saved last. */
const shareDetails = (t: Db, id: number, groupId: number) => t.run(
  `UPDATE products p SET category_id=s.category_id, name=s.name, description=s.description, brand=s.brand, hsn=s.hsn, gst_bps=s.gst_bps, manufacturer=s.manufacturer,
     origin_country=s.origin_country, food_type=s.food_type, updated_at=now() FROM products s WHERE s.id=$1 AND p.group_id=$2 AND p.id<>$1 AND NOT p.is_deleted`, [id, groupId]);

export async function createProduct(vendorId: number, p: ProductBody & { groupId?: number | null }): Promise<Row> {
  await assertCategory(p.categoryId, vendorId);
  await assertTax(vendorId, p);
  return tx(async (t) => {
    let first: Row | undefined;
    if (p.groupId) {
      first = await t.one("SELECT group_id, rating_avg, rating_count FROM products WHERE id=$1 AND vendor_id=$2 AND NOT is_deleted", [p.groupId, vendorId]);
      if (!first) throw notFound("Product");
      await t.run("SELECT id FROM products WHERE id=$1 FOR UPDATE", [first.groupId]);
      await assertNewOption(t, first.groupId, p, 0);
    }
    const row = (await t.one(
      `INSERT INTO products (category_id, name, description, unit, mrp, price, stock, image_url, is_active, hsn, gst_bps, manufacturer, origin_country, shelf_life, food_type, expires_on, color, brand, images, vendor_id, group_id, rating_avg, rating_count, cost_price, max_per_customer)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,coalesce($10,''),$11,coalesce($12,''),coalesce($13,''),coalesce($14,''),coalesce($15,''),nullif($16,'')::date,coalesce($17,''),coalesce($18,''),coalesce($19::text[],'{}'),$20,$21,$22,coalesce($23,0),$24,$25) RETURNING ${VENDOR_PRODUCT}`,
      [...values(p), vendorId, first?.groupId ?? null, first?.ratingAvg ?? null, first?.ratingCount ?? null, p.costPrice ?? null, p.maxPerCustomer ?? null]))!;
    if (first) await shareDetails(t, row.id, row.groupId);
    return row;
  });
}
/** `vendorId` null means the admin is editing. */
export async function updateProduct(id: number, vendorId: number | null, p: ProductBody): Promise<Row> {
  const old = await db.one("SELECT vendor_id, group_id, color, hsn, gst_bps FROM products WHERE id=$1 AND ($2::int IS NULL OR vendor_id=$2) AND NOT is_deleted", [id, vendorId]);
  if (!old) throw notFound("Product");
  await assertCategory(p.categoryId, old.vendorId);
  await assertTax(old.vendorId, p, old);
  return tx(async (t) => {
    await t.many("SELECT id FROM products WHERE group_id=$1 ORDER BY id FOR UPDATE", [old.groupId]);
    await assertNewOption(t, old.groupId, { ...p, color: p.color ?? old.color }, id);
    const row = await t.one(
      `UPDATE products SET category_id=$1, name=$2, description=$3, unit=$4, mrp=$5, price=$6, stock=$7, image_url=$8, is_active=$9, hsn=coalesce($10,hsn), gst_bps=coalesce($11,gst_bps),
         manufacturer=coalesce($12,manufacturer), origin_country=coalesce($13,origin_country), shelf_life=coalesce($14,shelf_life), food_type=coalesce($15,food_type),
         expires_on=CASE WHEN $16::text IS NULL THEN expires_on ELSE nullif($16,'')::date END, color=coalesce($17,color), brand=coalesce($18,brand), images=coalesce($19::text[],images),
         cost_price=CASE WHEN $22 THEN $23::int ELSE cost_price END, max_per_customer=CASE WHEN $24 THEN $25::int ELSE max_per_customer END, updated_at=now()
       WHERE id=$20 AND ($21::int IS NULL OR vendor_id=$21) AND NOT is_deleted RETURNING ${VENDOR_PRODUCT}`, [...values(p), id, vendorId, ...mine(p)]);
    if (!row) throw notFound("Product");
    await shareDetails(t, id, old.groupId);
    return row;
  });
}
export async function deleteProduct(id: number, vendorId: number | null) {
  if (!(await db.run("UPDATE products SET is_deleted=true, updated_at=now() WHERE id=$1 AND ($2::int IS NULL OR vendor_id=$2) AND NOT is_deleted", [id, vendorId])))
    throw notFound("Product");
}

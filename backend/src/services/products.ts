import { z } from "zod";
import { db, type Row } from "../db.js";
import { badRequest, f, notFound } from "../lib/http.js";

const base = z.object({
  categoryId: z.number({ error: "Choose a category" }).int().positive(), name: f.text("Product name"), description: f.optText(2000), unit: f.text("Unit / size", 40),
  mrp: f.paise.min(1, "MRP is required"), price: f.paise.min(1, "Selling price is required"),
  stock: z.number().int().min(0).max(1_000_000), imageUrl: f.image, isActive: z.boolean().default(true),
});
export const productBody = base.refine((p) => p.price <= p.mrp, "Selling price cannot be more than MRP");

const values = (p: z.infer<typeof productBody>) =>
  [p.categoryId, p.name, p.description, p.unit, p.mrp, p.price, p.stock, p.imageUrl ?? null, p.isActive];
export const VENDOR_PRODUCT = "id, vendor_id, category_id, name, description, unit, mrp, price, stock, image_url, is_active, is_blocked";
const assertCategory = async (id: number) => {
  if (!(await db.one("SELECT 1 FROM categories WHERE id=$1", [id]))) throw badRequest("category", "Choose a valid category");
};

export async function createProduct(vendorId: number, p: z.infer<typeof productBody>): Promise<Row> {
  await assertCategory(p.categoryId);
  return (await db.one(
    `INSERT INTO products (category_id, name, description, unit, mrp, price, stock, image_url, is_active, vendor_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${VENDOR_PRODUCT}`, [...values(p), vendorId]))!;
}
/** `vendorId` null means the admin is editing. */
export async function updateProduct(id: number, vendorId: number | null, p: z.infer<typeof productBody>): Promise<Row> {
  await assertCategory(p.categoryId);
  const row = await db.one(
    `UPDATE products SET category_id=$1, name=$2, description=$3, unit=$4, mrp=$5, price=$6, stock=$7, image_url=$8, is_active=$9, updated_at=now()
     WHERE id=$10 AND ($11::int IS NULL OR vendor_id=$11) AND NOT is_deleted RETURNING ${VENDOR_PRODUCT}`, [...values(p), id, vendorId]);
  if (!row) throw notFound("Product");
  return row;
}
export async function deleteProduct(id: number, vendorId: number | null) {
  if (!(await db.run("UPDATE products SET is_deleted=true, updated_at=now() WHERE id=$1 AND ($2::int IS NULL OR vendor_id=$2) AND NOT is_deleted", [id, vendorId])))
    throw notFound("Product");
}

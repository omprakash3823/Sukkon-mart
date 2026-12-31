import { db, type Row } from "../db.js";
import { ApiError, badRequest } from "../lib/http.js";
import { readSheet } from "../lib/sheet.js";
import { z } from "zod";
import { assertSize, addPhoto, fetchPhotos, photoLink, sourceOf, type Photo } from "./photos.js";
import { createProduct, newProductBody, productBody, updateProduct, VENDOR_PRODUCT } from "./products.js";

/**
 * Many products from one Excel or CSV file. A row with the same name, size and colour as a product of the shop changes that product,
 * so the same file can be used again for new prices and stock. Rows with the same name become sizes of one product.
 */

const MAX_ROWS = 1000;
const COLUMNS: Record<string, string[]> = {
  name: ["name", "product name", "product"], category: ["category"], brand: ["brand"], unit: ["size", "unit", "unit / size", "size / unit", "weight", "size / weight"], color: ["colour", "color"],
  mrp: ["mrp"], price: ["price", "selling price"], stock: ["stock", "quantity", "qty"], hsn: ["hsn", "hsn code"], gst: ["gst", "gst %", "gst rate"], description: ["description"],
  manufacturer: ["maker", "manufacturer"], originCountry: ["country of origin", "country"], shelfLife: ["best before"], foodType: ["veg / non-veg", "veg/non-veg", "veg"],
  cost: ["buying price", "cost price", "cost", "purchase price", "purchase rate", "rate"], limit: ["limit per customer", "max per customer", "limit"], photo: ["photo", "photo link", "image", "image link", "picture"],
};
const NEEDED = { name: "Name", category: "Category", unit: "Size", mrp: "MRP", price: "Price", stock: "Stock" };
const paise = (s: string) => { const t = s.replace(/[₹,\s]/g, ""); return t !== "" && Number.isFinite(Number(t)) ? Math.round(Number(t) * 100) : NaN; };
const FOOD: Record<string, "" | "veg" | "nonveg"> = { "": "", veg: "veg", "non-veg": "nonveg", nonveg: "nonveg", "non veg": "nonveg" };

export type ImportResult = { added: number; changed: number; photos: number; problems: { row: number; name: string; message: string }[] };
/** `photos` counts the new ones; those from links arrive a little later. With `check` nothing is saved: the shop first sees what would happen. */
export async function importProducts(vendorId: number, file: Buffer, check: boolean): Promise<ImportResult> {
  const { rows: [head = [], ...rows], numbers, pictures } = readSheet(file, MAX_ROWS + 1);
  const heads = head.map((h) => h.trim().toLowerCase().replace(/\s*\*$/, "")), at = Object.fromEntries(Object.entries(COLUMNS).map(([k, names]) => [k, heads.findIndex((h) => names.includes(h))]));
  const absent = Object.entries(NEEDED).filter(([k]) => at[k]! < 0).map(([, n]) => n);
  if (absent.length) throw badRequest("columns", `The first row must have these headings: ${absent.join(", ")}. Start from our example file.`);
  const filled = rows.map((cells, i) => ({ row: numbers[i + 1]!, cells })).filter(({ cells }) => cells.some((c) => c?.trim()));
  if (!filled.length) throw badRequest("empty", "There are no products in this file");
  if (filled.length > MAX_ROWS) throw badRequest("too_many", `A file can have at most ${MAX_ROWS} products. Split it into smaller files.`);

  const categories = new Map((await db.many("SELECT id, name, is_food FROM categories WHERE is_active")).map((c) => [c.name.toLowerCase(), c]));
  const { gstRates, fssai, gstin, gstScheme } = (await db.one("SELECT s.gst_rates, v.fssai, v.gstin, v.gst_scheme FROM settings s, vendors v WHERE v.id=$1", [vendorId]))!;
  const have: Row[] = await db.many(`SELECT ${VENDOR_PRODUCT} FROM products WHERE vendor_id=$1 AND NOT is_deleted ORDER BY id`, [vendorId]);
  const sources = new Map((await db.many("SELECT id, photo_source FROM products WHERE vendor_id=$1 AND photo_source IS NOT NULL AND image_url IS NOT NULL", [vendorId])).map((p) => [p.id, p.photoSource]));
  const jobs: Parameters<typeof fetchPhotos>[1] = [];
  const key = (name: string, color: string, unit: string) => [name, color, unit].join("\n").toLowerCase();
  const seen = new Set<string>(), result: ImportResult = { added: 0, changed: 0, photos: 0, problems: [] };

  for (const { row, cells } of filled) {
    const get = (k: string) => (at[k]! < 0 ? "" : (cells[at[k]!] ?? "").trim()), name = get("name");
    try {
      const category = categories.get(get("category").toLowerCase());
      if (!category) throw badRequest("category", get("category") ? `There is no category "${get("category")}"` : "Category is missing");
      const mrp = paise(get("mrp")), price = paise(get("price")), stock = get("stock").replace(/,/g, ""), k = key(name, get("color"), get("unit"));
      if (!Number.isFinite(mrp) || !Number.isFinite(price)) throw badRequest("price", "MRP and price must be numbers");
      if (!/^\d+$/.test(stock)) throw badRequest("stock", "Stock must be a whole number");
      if (seen.has(k)) throw badRequest("twice", "The same product, size and colour is in this file twice");
      const food = FOOD[get("foodType").toLowerCase()];
      if (food === undefined) throw badRequest("food", "Write veg or non-veg, or leave it empty");
      const gst = get("gst").replace("%", "").trim();
      let gstBps = gst === "" ? null : Math.round(Number(gst) * 100);
      if (gstBps != null && !gstRates.includes(gstBps) && Number(gst) > 0 && Number(gst) < 1) gstBps = Math.round(Number(gst) * 10_000); // a cell shown as 5% holds 0.05
      if (gstBps != null && !gstRates.includes(gstBps)) throw badRequest("gst_rate", `GST must be one of: ${gstRates.map((r: number) => `${r / 100}%`).join(", ")}`);

      const cost = get("cost") ? paise(get("cost")) : undefined, limit = get("limit") ? Number(get("limit")) : undefined;
      if (cost !== undefined && !Number.isFinite(cost)) throw badRequest("cost", "Buying price must be a number");
      if (limit !== undefined && !Number.isInteger(limit)) throw badRequest("limit", "Limit per customer must be a whole number");
      const picture = pictures.get(row), cell = get("photo"), link = cell && !cell.startsWith("#") ? photoLink(cell) : null; // Excel writes #VALUE! under a picture in a cell
      if (picture) assertSize(picture);
      else if (cell && !cell.startsWith("#") && !link) throw badRequest("photo", "Photo must be a link that starts with https://, or a picture placed on this row");
      const photo: Photo | null = picture ? { data: picture } : link ? { link } : null;

      const old = have.find((p) => key(p.name, p.color, p.unit) === k), group = old ?? have.find((p) => p.name.toLowerCase() === name.toLowerCase());
      // An empty cell leaves what is saved, or takes what the other sizes have.
      const or = (cell: string, field: string) => get(cell) || (group?.[field] ?? "");
      const input = { categoryId: category.id, name, description: or("description", "description"), unit: get("unit"), color: get("color"), brand: or("brand", "brand"), mrp, price, stock: Number(stock),
        imageUrl: group?.imageUrl ?? null, images: group?.images ?? [], isActive: old?.isActive ?? true, hsn: or("hsn", "hsn"), gstBps: gstBps ?? group?.gstBps ?? null,
        manufacturer: or("manufacturer", "manufacturer"), originCountry: or("originCountry", "originCountry"), shelfLife: or("shelfLife", "shelfLife"), foodType: food || group?.foodType || "",
        costPrice: cost, maxPerCustomer: limit === 0 ? null : limit }; // an empty cell keeps them, 0 takes the limit away
      const body = productBody.parse(input);
      if (category.isFood && !fssai) throw badRequest("fssai", "To sell food, first add the shop's 14-digit FSSAI number under My shop > Edit shop details");
      if (gstin && gstScheme === "regular" && (!body.hsn || body.gstBps == null)) throw badRequest("gst_details", "Your shop has a GSTIN, so each product needs its HSN code and GST rate");
      seen.add(k);
      const fresh = photo && !(old && sources.get(old.id) === sourceOf(photo)) ? photo : null; // the same file again brings nothing new
      if (!check) {
        const saved = old ? await updateProduct(old.id, vendorId, body) : await createProduct(vendorId, newProductBody.parse({ ...input, groupId: group?.groupId ?? null }));
        if (old) Object.assign(old, saved); else have.push(saved);
        if (fresh && "link" in fresh) jobs.push({ productId: saved.id, name, photo: fresh });
        else if (fresh) await addPhoto(saved.id, fresh).catch((e) => { if (!(e instanceof ApiError)) throw e; result.photos--; result.problems.push({ row, name, message: `Saved without its photo. ${e.message}` }); });
      } else if (!old) have.push({ ...input, id: 0 });
      result[old ? "changed" : "added"]++;
      if (fresh) result.photos++;
    } catch (e) {
      const message = e instanceof ApiError ? e.message : e instanceof z.ZodError ? e.issues[0]?.message : null;
      if (!message) throw e;
      result.problems.push({ row, name, message });
    }
  }
  fetchPhotos(vendorId, jobs);
  return result;
}

import { z } from "zod";
import { db } from "../db.js";
import { f } from "../lib/http.js";
import { dates, datesInOrder } from "./coupons.js";

/** Pictures at the top of the home page. */
export const bannerBody = z.object({
  title: f.text("Title", 80), imageUrl: z.string({ error: "Choose a picture" }).regex(/^\/(uploads|seed)\/[\w.\-]+$/, "Choose a picture"), linkType: z.enum(["none", "category", "product", "search"]), linkValue: f.optText(60),
  pincodes: z.array(f.pincode).max(200).default([]), ...dates, sortOrder: z.number().int().min(0).max(10_000).default(0), isActive: z.boolean(),
}).refine((b) => !["category", "product"].includes(b.linkType) || /^[1-9]\d{0,8}$/.test(b.linkValue), "Enter the number of the category or product to open")
  .refine((b) => b.linkType !== "search" || b.linkValue, "Enter what to search for").refine(datesInOrder, "The last day is before the first day");
const values = (b: z.infer<typeof bannerBody>) => [b.title, b.imageUrl, b.linkType, b.linkType === "none" ? "" : b.linkValue, b.pincodes, b.startsOn, b.endsOn, b.sortOrder, b.isActive];
export const bannerList = () => db.many("SELECT *, to_char(starts_on,'YYYY-MM-DD') AS starts_on, to_char(ends_on,'YYYY-MM-DD') AS ends_on FROM banners ORDER BY is_active DESC, sort_order, id");
export const addBanner = (b: z.infer<typeof bannerBody>) => db.one("INSERT INTO banners (title, image_url, link_type, link_value, pincodes, starts_on, ends_on, sort_order, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id", values(b));
export const editBanner = (id: number, b: z.infer<typeof bannerBody>) => db.run("UPDATE banners SET title=$1, image_url=$2, link_type=$3, link_value=$4, pincodes=$5, starts_on=$6, ends_on=$7, sort_order=$8, is_active=$9 WHERE id=$10", [...values(b), id]);

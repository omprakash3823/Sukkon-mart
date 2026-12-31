import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Response } from "express";
import multer from "multer";
import { config } from "../config.js";
import { pool } from "../db.js";
import { badRequest, notFound } from "../lib/http.js";

// Photos are kept in PostgreSQL. To move to S3/R2 when they outgrow it, only this file changes.
export const imageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single("image");

/** An Excel or CSV file with products. It is read once and not kept. It may carry photos, so it can be larger than one photo. */
export const sheetUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1 } }).single("file");

/** Trust the file's bytes, not its claimed type. */
function extensionOf(b: Buffer): string {
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return ".jpg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ".png";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return ".webp";
  throw badRequest("bad_image", "Please upload a JPG, PNG or WebP image");
}
async function save(isPublic: boolean, file: Express.Multer.File | undefined): Promise<string> {
  if (!file) throw badRequest("no_image", "Please choose an image");
  return saveBytes(isPublic, file.buffer);
}
export async function saveBytes(isPublic: boolean, data: Buffer): Promise<string> {
  const name = randomUUID() + extensionOf(data);
  await pool.query("INSERT INTO files (name, is_public, data) VALUES ($1,$2,$3)", [name, isPublic, data]);
  return name;
}
export const savePublicImage = async (file?: Express.Multer.File) => `/uploads/${await save(true, file)}`;
export const savePrivateImage = (file?: Express.Multer.File) => save(false, file);

/** Public names are random and never reused, so phones may cache them. Private images are never cached. */
export async function sendImage(res: Response, name: string, isPublic: boolean) {
  const { rows } = await pool.query("SELECT data FROM files WHERE name=$1 AND is_public=$2", [name, isPublic]);
  if (!rows[0]) throw notFound("Image");
  res.set("Cache-Control", isPublic ? "public, max-age=2592000, immutable" : "private, no-store").type(path.extname(name)).send(rows[0].data);
}

/** Copies photos saved on disk by earlier versions into the database. The files on disk are left alone. */
export async function importDiskImages() {
  for (const [folder, isPublic] of [["public", true], ["private", false]] as const) {
    const dir = path.join(config.uploadDir, folder);
    if (!existsSync(dir)) continue;
    const { rows } = await pool.query("SELECT name FROM files");
    const have = new Set(rows.map((r) => r.name));
    for (const name of readdirSync(dir).filter((n) => /\.(jpg|png|webp)$/.test(n) && !have.has(n)))
      await pool.query("INSERT INTO files (name, is_public, data) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [name, isPublic, readFileSync(path.join(dir, name))]);
  }
}

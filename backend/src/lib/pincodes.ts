import { readFileSync } from "node:fs";
import path from "node:path";

export type Pincode = { pincode: string; name: string; city: string; lat: number; lng: number };
/** Every pincode of India with the middle of its area. See data/README.md. */
export const PINCODES: ReadonlyMap<string, Pincode> = new Map(readFileSync(path.resolve("data/pincodes.csv"), "utf8").trim().split("\n").map((line) => {
  const [pincode = "", name = "", city = "", lat, lng] = line.split(",");
  return [pincode, { pincode, name, city, lat: Number(lat), lng: Number(lng) }];
}));

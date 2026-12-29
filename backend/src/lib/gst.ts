/** GST state codes. The first two digits of a GSTIN. */
export const STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi",
  "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
  "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh",
  "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa",
  "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands", "36": "Telangana",
  "37": "Andhra Pradesh", "38": "Ladakh",
};
/** Union territories without their own legislature charge UTGST in place of SGST. */
export const isUt = (state: string) => ["04", "26", "31", "35", "38"].includes(state);

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** The separate registration for collecting TCS has a C in the 14th place. */
export const isTcsGstin = (s: string) => checksOut(s, "C");
/** Checks state, pattern and check digit. Only the GST portal can tell whether the number is active and whose it is. */
export const isGstin = (s: string) => checksOut(s, "Z");
function checksOut(s: string, mark: string): boolean {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z][A-Z][0-9A-Z]$/.test(s) || s[13] !== mark || !STATES[s.slice(0, 2)]) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = DIGITS.indexOf(s[i]!) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return DIGITS[(36 - (sum % 36)) % 36] === s[14];
}

// Pincode prefixes that lie in one state. Prefixes shared by two states are null or left out, and the admin chooses.
const PREFIX: Record<string, string | null> = {
  "11": "07", "12": "06", "13": "06", "14": "03", "15": "03", "17": "02", "18": "01", "19": "01", "194": "38",
  "20": "09", "21": "09", "22": "09", "23": "09", "24": "09", "244": null, "246": null, "247": null, "248": "05", "249": "05",
  "25": "09", "26": "09", "262": null, "263": "05", "27": "09", "28": "09", "30": "08", "31": "08", "32": "08", "33": "08", "34": "08",
  "36": "24", "37": "24", "38": "24", "39": "24", "362": null, "396": null, "40": "27", "403": "30", "41": "27", "42": "27", "43": "27", "44": "27",
  "45": "23", "46": "23", "47": "23", "48": "23", "49": "22", "50": "36", "51": "37", "52": "37", "53": "37", "533": null,
  "56": "29", "57": "29", "58": "29", "59": "29", "60": "33", "605": null, "607": null, "609": null, "61": "33", "62": "33", "63": "33", "64": "33",
  "67": "32", "673": null, "68": "32", "682": null, "69": "32", "70": "19", "71": "19", "72": "19", "73": "19", "737": "11", "74": "19", "744": "35",
  "75": "21", "76": "21", "77": "21", "78": "18", "790": "12", "791": "12", "792": "12", "793": "17", "794": "17", "795": "14", "796": "15",
  "797": "13", "798": "13", "799": "16", "80": "10", "84": "10",
};
export const stateFromPincode = (pin: string): string | null =>
  pin.slice(0, 3) in PREFIX ? PREFIX[pin.slice(0, 3)]! : PREFIX[pin.slice(0, 2)] ?? null;

/** A shop's own state: its GSTIN decides, then what the admin chose, then the pincode. */
export const shopState = (v: { gstin?: string; stateCode?: string | null; pincode?: string }): string | null =>
  v.gstin && isGstin(v.gstin) ? v.gstin.slice(0, 2) : v.stateCode || stateFromPincode(v.pincode ?? "");

/** Takes the GST out of a price that includes it. The parts always add up to `total`, and CGST always equals SGST. */
export function splitTax(total: number, bps: number, interstate: boolean) {
  if (interstate) {
    const igst = Math.round((total * bps) / (10_000 + bps));
    return { taxable: total - igst, cgst: 0, sgst: 0, igst };
  }
  const half = Math.round((total * bps) / (2 * (10_000 + bps)));
  return { taxable: total - 2 * half, cgst: half, sgst: half, igst: 0 };
}

/** Adds tax to an amount without it, e.g. a commission. Always even, so it can be halved whichever way it is billed. */
export const addedTax = (amount: number, bps: number) => 2 * Math.round((amount * bps) / 20_000);
/** The share of `whole` for part number `from`..`to` of `of`. Shares of consecutive parts add up exactly. */
export const slice = (whole: number, from: number, to: number, of: number) => Math.round((whole * to) / of) - Math.round((whole * from) / of);

/** India's financial year starts on 1 April: 2026-12-29 -> "2627". */
export function financialYear(d: Date): string {
  const ist = new Date(d.getTime() + 330 * 60_000);
  const start = ist.getUTCFullYear() - (ist.getUTCMonth() < 3 ? 1 : 0);
  return `${String(start % 100).padStart(2, "0")}${String((start + 1) % 100).padStart(2, "0")}`;
}

import { z } from "zod";
import { db, type Db, type Row } from "../db.js";
import { conflict, f } from "../lib/http.js";

/** Delivery times a customer can choose, e.g. tomorrow 7 to 9 AM. Without any slot the app only offers "as soon as possible". */

const DAYS = 3, NOTICE_MINUTES = 30;
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time");
export const slotBody = z.object({ startTime: time, endTime: time, maxOrders: z.number().int().min(1).max(100_000).nullable(), isActive: z.boolean() }).refine((s) => s.endTime > s.startTime, "The end must be later than the start");
export const slotChoice = z.object({ id: z.number().int().positive(), date: f.day }).nullish();

const at = (time: string, date: string) => `((${date} + ${time}) AT TIME ZONE 'Asia/Kolkata')`;
const TAKEN = (start: string) => `(SELECT count(*) FROM orders o WHERE o.slot_id=s.id AND o.slot_start=${start} AND EXISTS (SELECT 1 FROM vendor_orders vo WHERE vo.order_id=o.id AND vo.status<>'cancelled'))`;
/** The coming days, without times that are too soon. Full ones stay visible. */
export const openSlots = () => db.many(
  `SELECT s.id, to_char(d,'YYYY-MM-DD') AS date, ${at("s.start_time", "d::date")} AS starts_at, ${at("s.end_time", "d::date")} AS ends_at,
     s.max_orders IS NOT NULL AND ${TAKEN(at("s.start_time", "d::date"))} >= s.max_orders AS is_full
   FROM delivery_slots s, generate_series((now() AT TIME ZONE 'Asia/Kolkata')::date, (now() AT TIME ZONE 'Asia/Kolkata')::date + ${DAYS - 1}, interval '1 day') d
   WHERE s.is_active AND ${at("s.start_time", "d::date")} > now() + interval '${NOTICE_MINUTES} minutes' ORDER BY starts_at, s.id`);

/** When a chosen time starts, for prices in the cart. takeSlot checks it again. */
export const slotStart = async (choice: z.infer<typeof slotChoice>): Promise<Date | null> =>
  choice ? (await db.one(`SELECT ${at("s.start_time", "$2::date")} AS at FROM delivery_slots s WHERE s.id=$1 AND s.is_active`, [choice.id, choice.date]))?.at ?? null : null;

/** Call inside the transaction that saves the order: the lock keeps two people from taking the last place. */
export async function takeSlot(t: Db, choice: z.infer<typeof slotChoice>): Promise<Row | null> {
  if (!choice) return null;
  const gone = conflict("slot_gone", "This delivery time is no longer available. Please choose another.");
  if (!(await t.one("SELECT 1 FROM delivery_slots WHERE id=$1 AND is_active FOR UPDATE", [choice.id]))) throw gone;
  const start = at("s.start_time", "$2::date");
  const s = await t.one(`SELECT s.id, ${start} AS starts_at, ${at("s.end_time", "$2::date")} AS ends_at, s.max_orders, ${TAKEN(start)} AS taken FROM delivery_slots s
    WHERE s.id=$1 AND ${start} > now() + interval '${NOTICE_MINUTES} minutes' AND $2::date < (now() AT TIME ZONE 'Asia/Kolkata')::date + ${DAYS}`, [choice.id, choice.date]);
  if (!s || (s.maxOrders != null && s.taken >= s.maxOrders)) throw gone;
  return s;
}
export const slotText = (o: Row): string => {
  const show = (d: Date, opt: Intl.DateTimeFormatOptions) => new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", ...opt });
  return `${show(o.slotStart, { day: "numeric", month: "short" })}, ${show(o.slotStart, { hour: "numeric", minute: "2-digit" })} to ${show(o.slotEnd, { hour: "numeric", minute: "2-digit" })}`;
};

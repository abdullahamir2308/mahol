/**
 * Date helpers for Mahol's single time zone (design.md 2.6: dates in Asia/Karachi).
 * Plans are stored as UTC instants; the host types and sees Karachi wall-clock time.
 */

export const KARACHI = "Asia/Karachi";

const WALL_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const WALL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Offset of `timeZone` from UTC at `date`, in minutes (east of UTC is positive). */
export function tzOffsetMinutes(date: Date, timeZone: string = KARACHI): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** UTC instant (ISO string or Date) to "YYYY-MM-DDTHH:mm" wall time in `timeZone`, the value format of `<input type="datetime-local">`. */
export function toWallTime(instant: string | Date, timeZone: string = KARACHI): string {
  const date = typeof instant === "string" ? new Date(instant) : instant;
  if (Number.isNaN(date.getTime())) return "";
  const shifted = new Date(date.getTime() + tzOffsetMinutes(date, timeZone) * 60000);
  return (
    `${pad(shifted.getUTCFullYear(), 4)}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}` +
    `T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`
  );
}

/** "YYYY-MM-DDTHH:mm" wall time in `timeZone` to a UTC ISO instant. Returns null for empty or invalid input. */
export function fromWallTime(wall: string, timeZone: string = KARACHI): string | null {
  const m = WALL_TIME.exec(wall);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const asIfUtc = Date.UTC(y, mo - 1, d, h, mi);
  if (Number.isNaN(asIfUtc)) return null;
  // Reject overflow such as 2026-02-31 (Date.UTC would roll it into March).
  const check = new Date(asIfUtc);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59) return null;
  // Two passes settle the offset even next to a DST change.
  let utc = asIfUtc;
  for (let i = 0; i < 2; i++) utc = asIfUtc - tzOffsetMinutes(new Date(utc), timeZone) * 60000;
  return new Date(utc).toISOString();
}

/** True for "YYYY-MM-DD" strings that are real calendar dates. */
export function isWallDate(value: string): boolean {
  const m = WALL_DATE.exec(value);
  if (!m) return false;
  const [y, mo, d] = m.slice(1).map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

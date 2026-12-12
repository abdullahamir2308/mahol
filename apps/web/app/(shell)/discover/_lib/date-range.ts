import { fromWallTime, isWallDate, toWallTime } from "@mahol/ui/lib/datetime";

/**
 * Date windows for the Discover filters. Everything is computed on the Asia/Karachi calendar
 * (design.md 2.6; Pakistan has no daylight saving, so a day is always 24 hours) and returned as UTC
 * instants for `discoverPlans({ from, to })`: `from` inclusive, `to` exclusive.
 */

export type WhenPreset = "weekend" | "next-week";

/** "This weekend" starts on Friday evening (as most event sites define it) and ends Monday 00:00. */
export const WEEKEND_START_HOUR = 18;

export interface DateWindow {
  from: Date;
  /** Exclusive upper bound; null = no upper bound. */
  to: Date | null;
}

const DAY_MS = 86_400_000;

/** "YYYY-MM-DD" of the Karachi calendar day that contains `instant`. */
export function karachiDate(instant: Date): string {
  return toWallTime(instant).slice(0, 10);
}

function parts(ymd: string): [number, number, number] {
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  return [y, m, d];
}

/** 0 = Sunday ... 6 = Saturday, for a calendar date (no time zone involved). */
export function weekdayOf(ymd: string): number {
  const [y, m, d] = parts(ymd);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays(ymd: string, days: number): string {
  const [y, m, d] = parts(ymd);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The UTC instant at which the Karachi calendar day `ymd` begins (plus `hour` o'clock). */
function karachiInstant(ymd: string, hour = 0): Date {
  const iso = fromWallTime(`${ymd}T${String(hour).padStart(2, "0")}:00`);
  if (!iso) throw new RangeError(`invalid date: ${ymd}`);
  return new Date(iso);
}

const laterOf = (a: Date, b: Date) => (a.getTime() >= b.getTime() ? a : b);

/** Friday 18:00 up to Monday 00:00 of the current weekend; from `now` when it is already under way. */
export function weekendWindow(now: Date): DateWindow {
  const today = karachiDate(now);
  const weekday = weekdayOf(today);
  // Days from today to this week's Friday (negative on Saturday and Sunday: the weekend is under way).
  const toFriday = weekday === 6 ? -1 : weekday === 0 ? -2 : 5 - weekday;
  const friday = addDays(today, toFriday);
  return {
    from: laterOf(karachiInstant(friday, WEEKEND_START_HOUR), now),
    to: karachiInstant(addDays(friday, 3)),
  };
}

/** Monday 00:00 to the following Monday 00:00 of the calendar week after the current one. */
export function nextWeekWindow(now: Date): DateWindow {
  const today = karachiDate(now);
  const weekday = weekdayOf(today);
  const untilMonday = (8 - weekday) % 7 || 7;
  const monday = addDays(today, untilMonday);
  return { from: karachiInstant(monday), to: karachiInstant(addDays(monday, 7)) };
}

/** One Karachi calendar day, or null when that day is over (nothing in it can still be joined). */
export function dayWindow(ymd: string, now: Date): DateWindow | null {
  if (!isWallDate(ymd)) return null;
  const to = karachiInstant(addDays(ymd, 1));
  if (to.getTime() <= now.getTime()) return null;
  return { from: laterOf(karachiInstant(ymd), now), to };
}

/** "Any time": everything from now on. */
export function upcomingWindow(now: Date): DateWindow {
  return { from: now, to: null };
}

export function presetWindow(preset: WhenPreset, now: Date): DateWindow {
  return preset === "weekend" ? weekendWindow(now) : nextWeekWindow(now);
}

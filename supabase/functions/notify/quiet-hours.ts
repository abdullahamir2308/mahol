/**
 * Quiet hours: 23:00-08:00 in the recipient's city timezone (default Asia/Karachi). Deferred
 * notifications stay pending with deliver_after set to the next 08:00 local; the 5-minute sweep
 * picks them up from there. Uses Intl only, so it follows tzdata (including DST) in Deno and Node.
 */
import { QUIET_HOURS_EXEMPT, type NotificationType } from "./prefs.ts";

export const DEFAULT_TIMEZONE = "Asia/Karachi";
export const QUIET_START_HOUR = 23;
export const QUIET_END_HOUR = 8;

/** Returns `timezone` when it is a valid IANA name, else the default. */
export function resolveTimezone(timezone: string | null | undefined): string {
  if (!timezone) return DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return timezone;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function localParts(date: Date, timeZone: string): LocalParts {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, format);
  }
  const out: Record<string, number> = {};
  for (const part of format.formatToParts(date)) {
    if (part.type !== "literal") out[part.type] = Number(part.value);
  }
  return {
    year: out.year ?? 0,
    month: out.month ?? 0,
    day: out.day ?? 0,
    hour: out.hour ?? 0,
    minute: out.minute ?? 0,
    second: out.second ?? 0,
  };
}

/** The local wall-clock time as if it were UTC, minus the instant: the zone's UTC offset in ms. */
function offsetMs(instant: Date, timeZone: string): number {
  const p = localParts(instant, timeZone);
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wallAsUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant at which the clock in `timeZone` reads the given wall time (two passes handle DST edges). */
function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  timeZone: string,
): Date {
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, 0, 0);
  let instant = new Date(wallAsUtc - offsetMs(new Date(wallAsUtc), timeZone));
  instant = new Date(wallAsUtc - offsetMs(instant, timeZone));
  return instant;
}

export function isQuietHours(now: Date, timezone: string | null | undefined): boolean {
  const { hour } = localParts(now, resolveTimezone(timezone));
  return hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR;
}

/** The next 08:00 in the recipient's timezone strictly after `now` (today's if it is before 08:00). */
export function nextQuietEnd(now: Date, timezone: string | null | undefined): Date {
  const zone = resolveTimezone(timezone);
  const local = localParts(now, zone);
  const dayOffset = local.hour < QUIET_END_HOUR ? 0 : 1;
  // Date.UTC normalises day overflow (31 + 1), so month ends need no special case.
  const target = new Date(Date.UTC(local.year, local.month - 1, local.day + dayOffset));
  return zonedTimeToUtc(
    target.getUTCFullYear(),
    target.getUTCMonth() + 1,
    target.getUTCDate(),
    QUIET_END_HOUR,
    zone,
  );
}

export type QuietDecision = { defer: false } | { defer: true; until: Date };

export function checkQuietHours(
  type: NotificationType,
  now: Date,
  timezone: string | null | undefined,
): QuietDecision {
  if (QUIET_HOURS_EXEMPT.has(type) || !isQuietHours(now, timezone)) return { defer: false };
  return { defer: true, until: nextQuietEnd(now, timezone) };
}

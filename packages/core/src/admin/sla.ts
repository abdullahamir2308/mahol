/**
 * Moderation SLA (docs/design.md §2.5 flow 6: "admin queue, target SLA 24h"). A report is on time when
 * it was handled (actioned or dismissed) within 24 hours of being filed. Pure functions with an
 * injected clock; the admin dashboard feeds them rows from `public.reports`.
 */

export const SLA_HOURS = 24;
/** An open report turns "due soon" at 75% of the SLA (18 hours). */
export const SLA_WARN_RATIO = 0.75;
/** The two windows the dashboard shows. */
export const SLA_WINDOWS_DAYS = [7, 30] as const;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export type ReportStatusName = "open" | "actioned" | "dismissed";

/** The part of a report row the SLA needs (snake_case, as the database returns it). */
export interface ReportTiming {
  status: ReportStatusName;
  created_at: string;
  handled_at: string | null;
}

/** `ok`: open and young; `due_soon`: open, 18 h or more; `breached`: open, 24 h or more; `met`/`missed`: handled. */
export type SlaState = "ok" | "due_soon" | "breached" | "met" | "missed";

function ms(value: string | number | Date): number {
  return typeof value === "number" ? value : new Date(value).getTime();
}

/** Age of a report in milliseconds (never negative). */
export function reportAgeMs(createdAt: string, now: Date | number): number {
  return Math.max(0, ms(now) - ms(createdAt));
}

/** How long a handled report took, or null while it is open. */
export function handlingTimeMs(report: ReportTiming): number | null {
  if (report.status === "open" || report.handled_at === null) return null;
  return Math.max(0, ms(report.handled_at) - ms(report.created_at));
}

export function reportSlaState(report: ReportTiming, now: Date | number): SlaState {
  const limit = SLA_HOURS * HOUR_MS;
  if (report.status !== "open") {
    const took = handlingTimeMs(report);
    return took !== null && took <= limit ? "met" : "missed";
  }
  const age = reportAgeMs(report.created_at, now);
  if (age >= limit) return "breached";
  if (age >= limit * SLA_WARN_RATIO) return "due_soon";
  return "ok";
}

/** Whole days, hours and minutes of a duration, for display ("1 d 3 h", "45 min"). */
export function ageParts(durationMs: number): { days: number; hours: number; minutes: number } {
  const total = Math.max(0, Math.floor(durationMs / 60_000));
  return {
    days: Math.floor(total / 1440),
    hours: Math.floor((total % 1440) / 60),
    minutes: total % 60,
  };
}

export interface SlaWindowSummary {
  days: number;
  /** Reports filed inside the window. */
  filed: number;
  /** Handled inside 24 hours. */
  withinSla: number;
  /** Handled later than 24 hours, plus still open after 24 hours. Open reports under 24 h are not counted yet. */
  outsideSla: number;
  /** withinSla / (withinSla + outsideSla) as a whole percent; null when nothing is due yet. */
  percentWithinSla: number | null;
}

export interface SlaSummary {
  openCount: number;
  /** Open reports older than the SLA. */
  openOverSla: number;
  /** Age of the oldest open report, or null when nothing is open. */
  oldestOpenAgeMs: number | null;
  windows: SlaWindowSummary[];
}

/**
 * Dashboard numbers. `reports` should hold every open report plus every report filed inside the longest
 * window; rows outside a window are ignored for that window.
 */
export function computeSlaSummary(
  reports: readonly ReportTiming[],
  now: Date | number,
  windowsDays: readonly number[] = SLA_WINDOWS_DAYS,
): SlaSummary {
  const nowMs = ms(now);
  const limit = SLA_HOURS * HOUR_MS;

  let openCount = 0;
  let openOverSla = 0;
  let oldest: number | null = null;
  for (const report of reports) {
    if (report.status !== "open") continue;
    openCount += 1;
    const age = reportAgeMs(report.created_at, nowMs);
    if (age >= limit) openOverSla += 1;
    if (oldest === null || age > oldest) oldest = age;
  }

  const windows = windowsDays.map((days): SlaWindowSummary => {
    const since = nowMs - days * DAY_MS;
    let filed = 0;
    let withinSla = 0;
    let outsideSla = 0;
    for (const report of reports) {
      if (ms(report.created_at) < since) continue;
      filed += 1;
      const state = reportSlaState(report, nowMs);
      if (state === "met") withinSla += 1;
      else if (state === "missed" || state === "breached") outsideSla += 1;
    }
    const due = withinSla + outsideSla;
    return {
      days,
      filed,
      withinSla,
      outsideSla,
      percentWithinSla: due === 0 ? null : Math.round((withinSla / due) * 100),
    };
  });

  return { openCount, openOverSla, oldestOpenAgeMs: oldest, windows };
}

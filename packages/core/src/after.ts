import { z } from "zod";
import { uuidSchema } from "./ids";
import { DEFAULT_PLAN_HOURS } from "./plans-membership";

/**
 * Day-of and after-the-plan rules (W2.4, S12): the confirm window, when attendance and ratings are
 * open, reliability bands and the inputs of the after-plan actions. Pure, no I/O. The database is the
 * authority (`confirm_plan`, `mark_attendance` and the ratings policies in
 * supabase/migrations/20261219100200_p2_social.sql); these rules only decide what the UI offers, and
 * never offer more than the database allows.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const toMs = (now: Date | number): number => (typeof now === "number" ? now : now.getTime());

/** "Confirm you're coming" is offered from this long before the start (the 24-hour reminder). */
export const CONFIRM_WINDOW_HOURS = 24;
/** Attendance can be marked and ratings sent for this long after a plan ends. */
export const AFTER_WINDOW_DAYS = 14;
export const RATING_COMMENT_MAX = 500;
export const MAX_ATTENDANCE_IDS = 200;

export interface PlanTimes {
  startsAt: string;
  endsAt: string | null;
}

/** The database's end: `coalesce(ends_at, starts_at)`. It decides how long the after window stays open. */
function databaseEnd(plan: PlanTimes): number {
  return Date.parse(plan.endsAt ?? plan.startsAt);
}

/** When people would say the plan is over: its end, or the start plus a few hours when no end is set. */
function felt(plan: PlanTimes): number {
  return plan.endsAt
    ? Date.parse(plan.endsAt)
    : Date.parse(plan.startsAt) + DEFAULT_PLAN_HOURS * HOUR_MS;
}

export type PlanPhase = "upcoming" | "in_progress" | "ended" | "closed";

/**
 * Where a plan is in its day. `closed` is after the 14-day window: attendance and ratings are
 * refused by the database.
 */
export function planPhase(plan: PlanTimes, now: Date | number): PlanPhase {
  const t = toMs(now);
  if (t < Date.parse(plan.startsAt)) return "upcoming";
  if (t > databaseEnd(plan) + AFTER_WINDOW_DAYS * DAY_MS) return "closed";
  return t < felt(plan) ? "in_progress" : "ended";
}

export type ConfirmWindow = "too_early" | "open" | "started";

/** `open` from 24 hours before the start until it starts (the database refuses confirming after the start). */
export function confirmWindow(startsAt: string, now: Date | number): ConfirmWindow {
  const until = Date.parse(startsAt) - toMs(now);
  if (until <= 0) return "started";
  return until <= CONFIRM_WINDOW_HOURS * HOUR_MS ? "open" : "too_early";
}

/** The host can mark who came from the start until 14 days after the end. */
export function canMarkAttendance(plan: PlanTimes, now: Date | number): boolean {
  const phase = planPhase(plan, now);
  return phase === "in_progress" || phase === "ended";
}

/** Members can rate once the plan is over, for 14 days. */
export function canRate(plan: PlanTimes, now: Date | number): boolean {
  return planPhase(plan, now) === "ended";
}

// --- Reliability -------------------------------------------------------------------------------

/**
 * What other people see instead of a number (docs/DECISIONS.md 2026-12-19). `null` means no badge:
 * a low score is never shown as a label to others. Mirrors `private.reliability_band`.
 */
export const RELIABILITY_BANDS = ["new", "reliable", "very_reliable"] as const;
export type ReliabilityBand = (typeof RELIABILITY_BANDS)[number];

/** The band from `get_public_profiles`, or null for no badge or anything unexpected. */
export function parseReliabilityBand(value: unknown): ReliabilityBand | null {
  return typeof value === "string" && (RELIABILITY_BANDS as readonly string[]).includes(value)
    ? (value as ReliabilityBand)
    : null;
}

/**
 * The person's own score as a whole number from 0 to 100, or null when they have no counted plan yet.
 * Postgres `numeric` reaches us as a number or a string.
 */
export function ownReliabilityScore(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(100, Math.max(0, Math.round(n)));
}

// --- Inputs of the after-plan actions ------------------------------------------------------------

export const ratingInputSchema = z.object({
  planId: uuidSchema,
  score: z.number().int().min(1).max(5),
  comment: z
    .string()
    .nullish()
    .transform((value) => {
      const text = (value ?? "").normalize("NFC").trim();
      return text === "" ? null : text;
    })
    .pipe(z.string().max(RATING_COMMENT_MAX).nullable()),
});
export type RatingInput = z.output<typeof ratingInputSchema>;

/** Who came and who did not, for one plan. An id may be in only one of the lists. */
export const attendanceInputSchema = z
  .object({
    planId: uuidSchema,
    attendedIds: z.array(uuidSchema).max(MAX_ATTENDANCE_IDS).default([]),
    noShowIds: z.array(uuidSchema).max(MAX_ATTENDANCE_IDS).default([]),
  })
  .transform((value) => ({
    planId: value.planId,
    attendedIds: [...new Set(value.attendedIds)],
    noShowIds: [...new Set(value.noShowIds)],
  }))
  .refine((value) => value.attendedIds.length + value.noShowIds.length > 0, {
    message: "nobody_marked",
  })
  .refine((value) => !value.attendedIds.some((id) => value.noShowIds.includes(id)), {
    message: "marked_twice",
  });
export type AttendanceInput = z.output<typeof attendanceInputSchema>;

export const confirmInputSchema = z.object({ planId: uuidSchema });

export const followInputSchema = z.object({ userId: uuidSchema, follow: z.boolean() });
export type FollowInput = z.output<typeof followInputSchema>;

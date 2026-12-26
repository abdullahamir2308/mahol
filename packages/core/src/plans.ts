import type { Gender } from "./schemas/profile-basics";

/**
 * Plan business rules (S6 create/edit, docs/design.md §2.4, docs/00-overview.md §1.3 and §3.4).
 * Pure functions and zod schemas, no I/O: the web app validates a plan with these before it calls the
 * database, and the same functions run in the browser for per-step feedback.
 *
 * The database is the source of truth (supabase/migrations/*_plans.sql and its guard triggers). These
 * rules mirror it so a host sees the problem on the right field, in their language, before a round
 * trip. Where they are stricter than the database (capacity 2..50 against 1..200, an area and a
 * meeting point before publishing) the product wants it. Every message is a stable code; the web app
 * maps it to `create.errors.<code>` in the catalogs.
 */

// ---------------------------------------------------------------------------------------------
// Vocabulary and limits
// ---------------------------------------------------------------------------------------------

/** `mixed` exists in the database enum but is disabled until it ships behind a flag (§1.3). */
export const PLAN_AUDIENCES = ["men_only", "women_only", "family"] as const;
export const PLAN_JOIN_MODES = ["open", "approval"] as const;
export const PLAN_SKILL_LEVELS = ["any", "beginner", "intermediate", "advanced"] as const;
export type PlanAudienceChoice = (typeof PLAN_AUDIENCES)[number];
export type PlanJoinMode = (typeof PLAN_JOIN_MODES)[number];
export type PlanSkillLevel = (typeof PLAN_SKILL_LEVELS)[number];
/** The database's `plan_status` enum. */
export type PlanLifecycleStatus = "draft" | "published" | "full" | "cancelled" | "completed";

/** Category slug whose plans are always women-only (docs/DECISIONS.md, `category_requires_women_only`). */
export const WOMENS_CIRCLES_SLUG = "womens-circles";

export const PLAN_TITLE_MIN = 3;
export const PLAN_TITLE_MAX = 80;
export const PLAN_DESCRIPTION_MAX = 2000;
export const PLAN_AREA_MAX = 100;
export const PLAN_MEETING_POINT_MAX = 500;
export const PLAN_MAPS_URL_MAX = 2048;
export const PLAN_COST_NOTE_MAX = 200;
/** Spots for joiners; the host does not use one. The database allows 1..200, the product 2..50. */
export const PLAN_CAPACITY_MIN = 2;
export const PLAN_CAPACITY_MAX = 50;
/** Whole PKR per person (database check: 0..10,000,000). */
export const PLAN_COST_MAX = 10_000_000;

/** Pakistan has one time zone and no daylight saving; plan days are Karachi calendar days (§2.6). */
export const PLAN_TIME_ZONE = "Asia/Karachi";

// ---------------------------------------------------------------------------------------------
// Error codes
// ---------------------------------------------------------------------------------------------

export const PLAN_ERROR_CODES = [
  "category_required",
  "category_women_only_host",
  "city_required",
  "city_closed",
  "title_required",
  "title_too_short",
  "title_too_long",
  "description_too_long",
  "starts_required",
  "starts_invalid",
  "starts_in_past",
  "ends_invalid",
  "ends_required",
  "ends_before_start",
  "ends_not_multi_day",
  "area_required",
  "area_too_long",
  "meeting_point_required",
  "meeting_point_too_long",
  "maps_url_invalid",
  "maps_url_too_long",
  "capacity_invalid",
  "capacity_too_small",
  "capacity_too_large",
  "capacity_below_taken",
  "cost_invalid",
  "cost_negative",
  "cost_too_large",
  "cost_note_too_long",
  "audience_required",
  "audience_not_allowed",
  "audience_must_be_women_only",
  "audience_locked",
  "join_mode_required",
  "skill_required",
] as const;

export type PlanErrorCode = (typeof PLAN_ERROR_CODES)[number];

export const PLAN_FIELDS = [
  "categoryId",
  "cityId",
  "title",
  "description",
  "skillLevel",
  "startsAt",
  "isMultiDay",
  "endsAt",
  "areaName",
  "meetingPoint",
  "mapsUrl",
  "capacity",
  "costPerPersonPkr",
  "costNote",
  "joinMode",
  "audience",
] as const;

export type PlanField = (typeof PLAN_FIELDS)[number];
export type PlanErrors = Partial<Record<PlanField, PlanErrorCode>>;

export function isPlanErrorCode(value: unknown): value is PlanErrorCode {
  return typeof value === "string" && (PLAN_ERROR_CODES as readonly string[]).includes(value);
}

/** Shown when input has the wrong shape altogether (a tampered request), so the UI never sees a raw zod message. */
export const FIELD_FALLBACK: Record<PlanField, PlanErrorCode> = {
  categoryId: "category_required",
  cityId: "city_required",
  title: "title_required",
  description: "description_too_long",
  skillLevel: "skill_required",
  startsAt: "starts_invalid",
  isMultiDay: "ends_invalid",
  endsAt: "ends_invalid",
  areaName: "area_too_long",
  meetingPoint: "meeting_point_too_long",
  mapsUrl: "maps_url_invalid",
  capacity: "capacity_invalid",
  costPerPersonPkr: "cost_invalid",
  costNote: "cost_note_too_long",
  joinMode: "join_mode_required",
  audience: "audience_required",
};

// ---------------------------------------------------------------------------------------------
// Steps (S6: What -> When/Where -> Spots & cost -> Who can join -> Review & publish)
// ---------------------------------------------------------------------------------------------

export const PLAN_STEPS = ["what", "when", "spots", "audience", "review"] as const;
export type PlanStep = (typeof PLAN_STEPS)[number];

/** Fields the host fills in on each step. `review` has none of its own. */
export const PLAN_STEP_FIELDS: Record<PlanStep, readonly PlanField[]> = {
  what: ["categoryId", "title", "description", "skillLevel"],
  when: ["cityId", "startsAt", "isMultiDay", "endsAt", "areaName", "meetingPoint", "mapsUrl"],
  spots: ["capacity", "costPerPersonPkr", "costNote", "joinMode"],
  audience: ["audience"],
  review: [],
};

/** The step a field belongs to (used to jump to the first step with an error). */
export function stepOfField(field: PlanField): PlanStep {
  for (const step of PLAN_STEPS) {
    if (PLAN_STEP_FIELDS[step].includes(field)) return step;
  }
  return "review";
}

/** The earliest step that holds an error, or null when there are none. */
export function firstStepWithErrors(errors: PlanErrors): PlanStep | null {
  const fields = Object.keys(errors) as PlanField[];
  if (fields.length === 0) return null;
  let first: PlanStep | null = null;
  for (const field of fields) {
    const step = stepOfField(field);
    if (first === null || PLAN_STEPS.indexOf(step) < PLAN_STEPS.indexOf(first)) first = step;
  }
  return first;
}

// ---------------------------------------------------------------------------------------------
// Audience rules (mirror private.audience_allows / private.can_host_plan)
// ---------------------------------------------------------------------------------------------

/** women_only only by women, men_only only by men, family by everyone. Unknown gender: nobody hosts. */
export function canHostAudience(
  audience: PlanAudienceChoice,
  gender: Gender | null | undefined,
): boolean {
  if (!gender) return false;
  if (audience === "women_only") return gender === "female";
  if (audience === "men_only") return gender === "male";
  return true;
}

/** The audiences a host of this gender may choose, in display order. */
export function hostableAudiences(gender: Gender | null | undefined): PlanAudienceChoice[] {
  return PLAN_AUDIENCES.filter((audience) => canHostAudience(audience, gender));
}

/** The audience a category forces, or null when the host chooses. */
export function requiredAudienceForCategory(
  categorySlug: string | null | undefined,
): PlanAudienceChoice | null {
  return categorySlug === WOMENS_CIRCLES_SLUG ? "women_only" : null;
}

// ---------------------------------------------------------------------------------------------
// Time helpers
// ---------------------------------------------------------------------------------------------

const karachiDayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: PLAN_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "YYYY-MM-DD" of an instant on the Karachi calendar. */
export function karachiDay(instant: string | number | Date): string {
  return karachiDayFormat.format(new Date(instant));
}

/** Milliseconds for an ISO-like instant string, or null when it isn't a real date and time. */
export function instantMs(value: unknown): number | null {
  if (typeof value !== "string") return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export const nowMs = (now: Date | number): number =>
  typeof now === "number" ? now : now.getTime();

/** Per-person cost in whole PKR for a total, rounded UP so the host never pays the difference. */
export function perPersonCost(totalPkr: number | null | undefined, people: number | null): number {
  if (!totalPkr || totalPkr <= 0) return 0;
  if (!people || !Number.isInteger(people) || people < 1) return 0;
  return Math.ceil(Math.round(totalPkr) / people);
}

/** Coarse status of a stored plan, for deciding what a host may still do. */
export function isEditableStatus(status: PlanLifecycleStatus): boolean {
  return status === "draft" || status === "published" || status === "full";
}

/** The audience cannot change once a plan has left draft (the database raises `audience_locked`). */
export function isAudienceLocked(status: PlanLifecycleStatus | null | undefined): boolean {
  return status !== null && status !== undefined && status !== "draft";
}

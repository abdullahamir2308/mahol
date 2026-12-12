import { z } from "zod";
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
const FIELD_FALLBACK: Record<PlanField, PlanErrorCode> = {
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
function instantMs(value: unknown): number | null {
  if (typeof value !== "string") return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

const nowMs = (now: Date | number): number => (typeof now === "number" ? now : now.getTime());

/** Per-person cost in whole PKR for a total, rounded UP so the host never pays the difference. */
export function perPersonCost(totalPkr: number | null | undefined, people: number | null): number {
  if (!totalPkr || totalPkr <= 0) return 0;
  if (!people || !Number.isInteger(people) || people < 1) return 0;
  return Math.ceil(Math.round(totalPkr) / people);
}

// ---------------------------------------------------------------------------------------------
// Schema (field-level rules; cross-field and context rules follow in `contextErrors`)
// ---------------------------------------------------------------------------------------------

/** "draft" needs only what the database requires; "publish" is the full set a published plan needs. */
export type PlanMode = "draft" | "publish";

/** Trimmed text, empty -> null, too long -> `tooLong`. */
function optionalText(max: number, tooLong: PlanErrorCode) {
  return z
    .string()
    .nullish()
    .transform((value) => {
      const text = (value ?? "").normalize("NFC").trim();
      return text === "" ? null : text;
    })
    .pipe(z.string().max(max, { error: tooLong }).nullable());
}

/** Required text for publishing, optional for a draft. */
function placeText(max: number, tooLong: PlanErrorCode, required: PlanErrorCode, mode: PlanMode) {
  const base = optionalText(max, tooLong);
  return mode === "publish"
    ? base.pipe(z.string({ error: required }).min(1, { error: required }))
    : base;
}

const titleSchema = z
  .string({ error: "title_required" })
  .transform((v) => v.normalize("NFC").trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(1, { error: "title_required" })
      .min(PLAN_TITLE_MIN, { error: "title_too_short" })
      .max(PLAN_TITLE_MAX, { error: "title_too_long" }),
  );

const isoInstant = (missing: PlanErrorCode, invalid: PlanErrorCode) =>
  z
    .string({ error: missing })
    .min(1, { error: missing })
    .refine((v) => instantMs(v) !== null, { error: invalid })
    .transform((v) => new Date(Date.parse(v)).toISOString());

const mapsUrlSchema = optionalText(PLAN_MAPS_URL_MAX, "maps_url_too_long").pipe(
  z
    .string()
    .refine(
      (value) => {
        try {
          return new URL(value).protocol === "https:";
        } catch {
          return false;
        }
      },
      { error: "maps_url_invalid" },
    )
    .nullable(),
);

const capacitySchema = z
  .number({ error: "capacity_invalid" })
  .int({ error: "capacity_invalid" })
  .min(PLAN_CAPACITY_MIN, { error: "capacity_too_small" })
  .max(PLAN_CAPACITY_MAX, { error: "capacity_too_large" });

const costSchema = z
  .number({ error: "cost_invalid" })
  .int({ error: "cost_invalid" })
  .min(0, { error: "cost_negative" })
  .max(PLAN_COST_MAX, { error: "cost_too_large" });

/** Field-level schema for a plan. Cross-field and context rules are applied by `validatePlan`. */
export function planFieldsSchema(mode: PlanMode) {
  return z.object({
    categoryId: z.uuid({ error: "category_required" }),
    cityId: z.uuid({ error: "city_required" }),
    title: titleSchema,
    description: optionalText(PLAN_DESCRIPTION_MAX, "description_too_long"),
    skillLevel: z.enum(PLAN_SKILL_LEVELS, { error: "skill_required" }),
    startsAt: isoInstant("starts_required", "starts_invalid"),
    isMultiDay: z.boolean().default(false),
    endsAt: z
      .string()
      .nullish()
      .transform((v) => (v ? v : null))
      .pipe(
        z
          .string()
          .refine((v) => instantMs(v) !== null, { error: "ends_invalid" })
          .transform((v) => new Date(Date.parse(v)).toISOString())
          .nullable(),
      ),
    areaName: placeText(PLAN_AREA_MAX, "area_too_long", "area_required", mode),
    meetingPoint: placeText(
      PLAN_MEETING_POINT_MAX,
      "meeting_point_too_long",
      "meeting_point_required",
      mode,
    ),
    mapsUrl: mapsUrlSchema,
    capacity: capacitySchema,
    costPerPersonPkr: costSchema,
    costNote: optionalText(PLAN_COST_NOTE_MAX, "cost_note_too_long"),
    joinMode: z.enum(PLAN_JOIN_MODES, { error: "join_mode_required" }),
    audience: z.enum(PLAN_AUDIENCES, { error: "audience_required" }),
  });
}

/** A validated, normalised plan, ready to be written. */
export type PlanData = z.output<ReturnType<typeof planFieldsSchema>>;

// ---------------------------------------------------------------------------------------------
// Context rules (need "now", the host's gender, the category, and the stored plan when editing)
// ---------------------------------------------------------------------------------------------

/** What the database already holds for a plan being edited. */
export interface ExistingPlan {
  status: PlanLifecycleStatus;
  audience: PlanAudienceChoice;
  startsAt: string;
  /** Joiners holding a spot (requested + approved). The capacity cannot drop below it. */
  spotsTaken: number;
}

export interface PlanRuleContext {
  /** Injected so tests are deterministic. */
  now: Date | number;
  hostGender: Gender | null;
  /** Slug of the chosen category (for the Women's circles rule); null when none is chosen yet. */
  categorySlug: string | null;
  /** Present when editing a stored plan. */
  existing?: ExistingPlan | null;
}

/**
 * Rules that depend on more than one field or on the world. Each reads only raw fields that are
 * themselves valid, so a typo in one field never hides an unrelated error in another.
 */
function contextErrors(input: Record<string, unknown>, ctx: PlanRuleContext): PlanErrors {
  const errors: PlanErrors = {};
  const existing = ctx.existing ?? null;

  // Start in the future. Like the database, a stored plan that already started and keeps its
  // start is left alone; a draft must always be moved to the future before it can go live.
  const startsMs = instantMs(input.startsAt);
  if (startsMs !== null) {
    const unchanged =
      existing !== null && existing.status !== "draft" && instantMs(existing.startsAt) === startsMs;
    if (!unchanged && startsMs <= nowMs(ctx.now)) errors.startsAt = "starts_in_past";
  }

  // Multi-day needs an end on a later Karachi day; any end must come after the start.
  const endsRaw = typeof input.endsAt === "string" && input.endsAt !== "" ? input.endsAt : null;
  const endsMs = endsRaw === null ? null : instantMs(endsRaw);
  if (input.isMultiDay === true && endsRaw === null) {
    errors.endsAt = "ends_required";
  } else if (endsMs !== null && startsMs !== null) {
    if (endsMs <= startsMs) errors.endsAt = "ends_before_start";
    else if (input.isMultiDay === true && karachiDay(endsMs) <= karachiDay(startsMs)) {
      errors.endsAt = "ends_not_multi_day";
    }
  }

  // Women's circles: women host them, and they are always women-only.
  const forced = requiredAudienceForCategory(ctx.categorySlug);
  if (forced !== null && !canHostAudience(forced, ctx.hostGender)) {
    errors.categoryId = "category_women_only_host";
  }

  const audience = input.audience;
  const knownAudience = (PLAN_AUDIENCES as readonly unknown[]).includes(audience)
    ? (audience as PlanAudienceChoice)
    : null;
  if (knownAudience !== null) {
    if (existing !== null && existing.status !== "draft" && existing.audience !== knownAudience) {
      // Members joined under the published audience; it cannot change afterwards.
      errors.audience = "audience_locked";
    } else if (forced !== null && knownAudience !== forced) {
      errors.audience = "audience_must_be_women_only";
    } else if (!canHostAudience(knownAudience, ctx.hostGender)) {
      errors.audience = "audience_not_allowed";
    }
  }

  const capacity = input.capacity;
  if (
    existing !== null &&
    typeof capacity === "number" &&
    Number.isInteger(capacity) &&
    capacity < existing.spotsTaken
  ) {
    errors.capacity = "capacity_below_taken";
  }

  return errors;
}

// ---------------------------------------------------------------------------------------------
// Validation entry points
// ---------------------------------------------------------------------------------------------

export type PlanValidation = { ok: true; data: PlanData } | { ok: false; errors: PlanErrors };

/**
 * Validates a plan for saving as a draft (`mode: "draft"`) or for publishing / saving a published
 * plan (`mode: "publish"`). Returns the normalised plan, or the first error code per field.
 */
export function validatePlan(input: unknown, ctx: PlanRuleContext, mode: PlanMode): PlanValidation {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const parsed = planFieldsSchema(mode).safeParse(raw);

  const errors: PlanErrors = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? "") as PlanField;
      if ((PLAN_FIELDS as readonly string[]).includes(field) && errors[field] === undefined) {
        errors[field] = isPlanErrorCode(issue.message) ? issue.message : FIELD_FALLBACK[field];
      }
    }
  }
  // Context rules fill in fields that passed their own checks.
  for (const [field, code] of Object.entries(contextErrors(raw, ctx)) as [
    PlanField,
    PlanErrorCode,
  ][]) {
    if (errors[field] === undefined) errors[field] = code;
  }

  if (Object.keys(errors).length > 0 || !parsed.success) {
    return { ok: false, errors };
  }
  return { ok: true, data: parsed.data };
}

/** Errors of one step only, for "Next". The host is not shown errors for steps they haven't reached. */
export function validatePlanStep(
  input: unknown,
  ctx: PlanRuleContext,
  step: PlanStep,
  mode: PlanMode = "publish",
): PlanErrors {
  const result = validatePlan(input, ctx, mode);
  if (result.ok) return {};
  const out: PlanErrors = {};
  for (const field of PLAN_STEP_FIELDS[step]) {
    const code = result.errors[field];
    if (code) out[field] = code;
  }
  return out;
}

/** Coarse status of a stored plan, for deciding what a host may still do. */
export function isEditableStatus(status: PlanLifecycleStatus): boolean {
  return status === "draft" || status === "published" || status === "full";
}

/** The audience cannot change once a plan has left draft (the database raises `audience_locked`). */
export function isAudienceLocked(status: PlanLifecycleStatus | null | undefined): boolean {
  return status !== null && status !== undefined && status !== "draft";
}

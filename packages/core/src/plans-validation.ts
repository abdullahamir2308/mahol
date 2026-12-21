import { z } from "zod";
import {
  FIELD_FALLBACK,
  PLAN_AREA_MAX,
  PLAN_AUDIENCES,
  PLAN_CAPACITY_MAX,
  PLAN_CAPACITY_MIN,
  PLAN_COST_MAX,
  PLAN_COST_NOTE_MAX,
  PLAN_DESCRIPTION_MAX,
  PLAN_FIELDS,
  PLAN_JOIN_MODES,
  PLAN_MAPS_URL_MAX,
  PLAN_MEETING_POINT_MAX,
  PLAN_SKILL_LEVELS,
  PLAN_STEP_FIELDS,
  PLAN_TITLE_MAX,
  PLAN_TITLE_MIN,
  canHostAudience,
  instantMs,
  isPlanErrorCode,
  karachiDay,
  nowMs,
  requiredAudienceForCategory,
  type PlanAudienceChoice,
  type PlanErrorCode,
  type PlanErrors,
  type PlanField,
  type PlanLifecycleStatus,
  type PlanStep,
} from "./plans";
import type { Gender } from "./schemas/profile-basics";

/**
 * Plan validation (zod). Kept apart from the pure plan vocabulary in `./plans` so the create form can load it
 * as its own chunk: a module that builds zod schemas at the top level is kept whole once any export is used.
 */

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

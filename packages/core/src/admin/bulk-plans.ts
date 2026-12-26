import {
  karachiDay,
  PLAN_AUDIENCES,
  PLAN_JOIN_MODES,
  PLAN_SKILL_LEVELS,
  type PlanAudienceChoice,
  type PlanErrorCode,
  type PlanField,
  type PlanJoinMode,
  type PlanSkillLevel,
} from "../plans";
import type { Gender } from "../schemas/profile-basics";
import { adminEmailSchema } from "./accounts";
import { BULK_COLUMNS, bulkRawRowSchema, type BulkColumn, type BulkRawRow } from "./bulk-columns";
import { validatePlanForHost } from "./host-plan";

/**
 * Row-level validation for the ambassador bulk-create tool. It reuses the same plan rules as the create
 * form (`validatePlan`, publish mode) with the HOST's gender as context, so the audience rules apply to
 * the host and never to the ambassador. A host who hides from men has no name or gender in what a man
 * sees (`gender` is null, `nameHidden` true): only family plans are accepted for them here, and the
 * database applies the real audience rule when the plan is created. The server runs this on every dry run and again before it
 * creates anything: the browser's copy is only a preview.
 */

export type BulkErrorCode =
  | PlanErrorCode
  | "invalid_row"
  | "host_required"
  | "host_invalid"
  | "host_not_found"
  | "city_required"
  | "city_unknown"
  | "category_required"
  | "category_unknown"
  | "duplicate_in_file";

export interface BulkRowError {
  /** The CSV column to look at, or "row" when the whole row is the problem. */
  column: BulkColumn | "row";
  code: BulkErrorCode;
}

export interface BulkHost {
  id: string;
  /** Null when the host hides from men and the caller is not a woman. */
  firstName: string | null;
  lastInitial: string | null;
  /** Null when hidden, as for the name. */
  gender: Gender | null;
  nameHidden: boolean;
  /** Last 4 digits of the phone, so a hidden host can still be recognised from the file. */
  phoneLast4: string | null;
  /** The address partly hidden ("a***n@gmail.com"), for a host without a phone. */
  emailHint: string | null;
}
export interface BulkRef {
  id: string;
  slug: string;
}

export interface BulkContext {
  now: Date | number;
  /** Live cities by lower-case slug. */
  cities: ReadonlyMap<string, BulkRef>;
  /** Live categories by lower-case slug. */
  categories: ReadonlyMap<string, BulkRef>;
  /** Verified, active hosts by phone digits as `normalizeHostPhone` writes them (923XXXXXXXXX). */
  hostsByPhone: ReadonlyMap<string, BulkHost>;
  /** The same by e-mail address, as `normalizeHostEmail` writes it. */
  hostsByEmail: ReadonlyMap<string, BulkHost>;
}

/** What `create_plan_for_host` needs, validated and normalised. */
export interface BulkPlanPayload {
  hostId: string;
  categoryId: string;
  cityId: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string | null;
  areaName: string | null;
  meetingPoint: string | null;
  mapsUrl: string | null;
  capacity: number;
  costPerPersonPkr: number;
  costNote: string | null;
  audience: PlanAudienceChoice;
  joinMode: PlanJoinMode;
  skillLevel: PlanSkillLevel;
}

export type BulkRowResult =
  | { row: number; ok: true; plan: BulkPlanPayload; host: BulkHost }
  | { row: number; ok: false; errors: BulkRowError[] };

export interface BulkValidation {
  rows: BulkRowResult[];
  okCount: number;
  errorCount: number;
}

// ---------------------------------------------------------------------------------------------
// Field readers
// ---------------------------------------------------------------------------------------------

/**
 * Pakistani mobile numbers as the digits Supabase Auth stores: "923001234567". Accepts "+923001234567",
 * "923001234567", "03001234567", "0300-1234567" and "3001234567". Anything else is null.
 */
export function normalizeHostPhone(value: string): string | null {
  const digits = value.replace(/[\s()-]/g, "").replace(/^\+/, "");
  if (!/^\d+$/.test(digits)) return null;
  let national: string;
  if (digits.startsWith("92")) national = digits.slice(2);
  else if (digits.startsWith("0")) national = digits.slice(1);
  else national = digits;
  return /^3\d{9}$/.test(national) ? `92${national}` : null;
}

/** An address in small letters, or null. A host is looked up by the exact address of their account. */
export function normalizeHostEmail(value: string): string | null {
  const parsed = adminEmailSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Pakistan time has no daylight saving, so a local wall time is the instant at +05:00. */
const KARACHI_OFFSET = "+05:00";

/**
 * "2026-12-26 10:00" or "2026-12-26T10:00" (Karachi time), or an ISO instant with an explicit offset or
 * Z. Returns a UTC ISO string, or null when it isn't a real date and time.
 */
export function parseSheetInstant(value: string): string | null {
  const text = value.trim();
  const local = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/.exec(text);
  if (local) {
    const [, y, mo, d, h, mi] = local as unknown as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const year = Number(y);
    const month = Number(mo);
    const day = Number(d);
    const hour = Number(h);
    const minute = Number(mi);
    const check = new Date(Date.UTC(year, month - 1, day));
    const realDay =
      check.getUTCFullYear() === year &&
      check.getUTCMonth() === month - 1 &&
      check.getUTCDate() === day;
    if (!realDay || hour > 23 || minute > 59) return null;
    const iso = `${y}-${mo}-${d}T${String(hour).padStart(2, "0")}:${mi}:00${KARACHI_OFFSET}`;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(text)) {
    const ms = Date.parse(text);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  return null;
}

function wholeNumber(value: string, empty: number | null): number {
  const text = value.replace(/[\s,]/g, "");
  if (text === "") return empty ?? Number.NaN;
  return /^\d+$/.test(text) ? Number(text) : Number.NaN;
}

const AUDIENCE_ALIASES: Record<string, PlanAudienceChoice> = {
  men: "men_only",
  women: "women_only",
  ladies: "women_only",
  all: "family",
};

function readEnum<T extends string>(
  value: string,
  allowed: readonly T[],
  fallback: T | null,
  aliases: Record<string, T> = {},
): T | "" {
  const key = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (key === "") return fallback ?? "";
  if ((allowed as readonly string[]).includes(key)) return key as T;
  return aliases[key] ?? ("" as const);
}

const FIELD_TO_COLUMN: Record<PlanField, BulkColumn> = {
  categoryId: "category",
  cityId: "city",
  title: "title",
  description: "description",
  skillLevel: "skill_level",
  startsAt: "starts_at",
  isMultiDay: "ends_at",
  endsAt: "ends_at",
  areaName: "area",
  meetingPoint: "meeting_point",
  mapsUrl: "maps_url",
  capacity: "capacity",
  costPerPersonPkr: "cost_pkr",
  costNote: "cost_note",
  joinMode: "join_mode",
  audience: "audience",
};

const COLUMN_ORDER = new Map<string, number>([
  ...BULK_COLUMNS.map((c, i) => [c, i] as const),
  ["row", -1],
]);

// ---------------------------------------------------------------------------------------------
// One row
// ---------------------------------------------------------------------------------------------

export function validateBulkRow(input: unknown, ctx: BulkContext): BulkRowResult {
  const parsed = bulkRawRowSchema.safeParse(input);
  if (!parsed.success) {
    const row =
      typeof (input as { row?: unknown } | null)?.row === "number"
        ? (input as { row: number }).row
        : 0;
    return { row, ok: false, errors: [{ column: "row", code: "invalid_row" }] };
  }
  const { row, values } = parsed.data;
  const errors: BulkRowError[] = [];
  const add = (column: BulkColumn | "row", code: BulkErrorCode) => {
    if (!errors.some((e) => e.column === column)) errors.push({ column, code });
  };

  // Host.
  let host: BulkHost | null = null;
  if (values.host === "") add("host", "host_required");
  else {
    const email = values.host.includes("@") ? normalizeHostEmail(values.host) : null;
    const phone = normalizeHostPhone(values.host);
    if (email === null && phone === null) add("host", "host_invalid");
    else {
      host =
        (email !== null ? ctx.hostsByEmail.get(email) : ctx.hostsByPhone.get(phone ?? "")) ?? null;
      if (host === null) add("host", "host_not_found");
    }
  }

  // City and category (live ones only: anything else reads as unknown).
  const city = values.city === "" ? null : (ctx.cities.get(values.city.toLowerCase()) ?? null);
  if (values.city === "") add("city", "city_required");
  else if (city === null) add("city", "city_unknown");
  const category =
    values.category === "" ? null : (ctx.categories.get(values.category.toLowerCase()) ?? null);
  if (values.category === "") add("category", "category_required");
  else if (category === null) add("category", "category_unknown");

  // The plan itself, with the same rules as the create form.
  const startsAt =
    values.starts_at === "" ? "" : (parseSheetInstant(values.starts_at) ?? values.starts_at);
  const endsAt =
    values.ends_at === "" ? null : (parseSheetInstant(values.ends_at) ?? values.ends_at);
  const isMultiDay =
    startsAt !== "" &&
    endsAt !== null &&
    parseSheetInstant(startsAt) !== null &&
    parseSheetInstant(endsAt) !== null
      ? karachiDay(endsAt) > karachiDay(startsAt)
      : false;
  const planInput = {
    categoryId: category?.id ?? "",
    cityId: city?.id ?? "",
    title: values.title,
    description: values.description,
    skillLevel: readEnum<PlanSkillLevel>(values.skill_level, PLAN_SKILL_LEVELS, "any"),
    startsAt,
    isMultiDay,
    endsAt,
    areaName: values.area,
    meetingPoint: values.meeting_point,
    mapsUrl: values.maps_url,
    capacity: wholeNumber(values.capacity, null),
    costPerPersonPkr: wholeNumber(values.cost_pkr, 0),
    costNote: values.cost_note,
    joinMode: readEnum<PlanJoinMode>(values.join_mode, PLAN_JOIN_MODES, "approval"),
    audience: readEnum<PlanAudienceChoice>(values.audience, PLAN_AUDIENCES, null, AUDIENCE_ALIASES),
  };
  // Without a known host there is no gender to judge the audience by (a hidden host is handled inside).
  const result = validatePlanForHost(planInput, {
    now: ctx.now,
    hostGender: host === null ? null : host.gender,
    categorySlug: category?.slug ?? null,
  });
  if (!result.ok) {
    for (const [field, code] of Object.entries(result.errors) as [PlanField, PlanErrorCode][]) {
      // The host error says it all when there is no host to judge the audience by.
      if (host === null && (code === "audience_not_allowed" || code === "category_women_only_host"))
        continue;
      // The city and category columns already have their own, clearer errors.
      if ((field === "cityId" && city === null) || (field === "categoryId" && category === null))
        continue;
      add(FIELD_TO_COLUMN[field], code);
    }
  }

  if (errors.length > 0 || !result.ok || host === null || city === null || category === null) {
    errors.sort((a, b) => (COLUMN_ORDER.get(a.column) ?? 0) - (COLUMN_ORDER.get(b.column) ?? 0));
    return { row, ok: false, errors };
  }
  const data = result.data;
  return {
    row,
    ok: true,
    host,
    plan: {
      hostId: host.id,
      categoryId: data.categoryId,
      cityId: data.cityId,
      title: data.title,
      description: data.description,
      startsAt: data.startsAt,
      endsAt: data.endsAt,
      areaName: data.areaName,
      meetingPoint: data.meetingPoint,
      mapsUrl: data.mapsUrl,
      capacity: data.capacity,
      costPerPersonPkr: data.costPerPersonPkr,
      costNote: data.costNote,
      audience: data.audience,
      joinMode: data.joinMode,
      skillLevel: data.skillLevel,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// All rows
// ---------------------------------------------------------------------------------------------

/** Phones to look up for these rows (valid, distinct), so the caller can resolve hosts in one query. */
export function hostPhonesOf(rows: readonly BulkRawRow[]): string[] {
  const phones = new Set<string>();
  for (const row of rows) {
    const phone = normalizeHostPhone(row.values.host);
    if (phone !== null) phones.add(phone);
  }
  return [...phones];
}

/** The same for hosts given by e-mail address. */
export function hostEmailsOf(rows: readonly BulkRawRow[]): string[] {
  const emails = rows.map((row) =>
    row.values.host.includes("@") ? normalizeHostEmail(row.values.host) : null,
  );
  return [...new Set(emails.filter((email) => email !== null))];
}

/**
 * Validates every row. The same plan twice in one file (same host, title and start) is an error on the
 * second row; the database refuses repeats of plans that already exist (`duplicate_plan`).
 */
export function validateBulkRows(rows: readonly unknown[], ctx: BulkContext): BulkValidation {
  const seen = new Set<string>();
  const results = rows.map((input): BulkRowResult => {
    const result = validateBulkRow(input, ctx);
    if (!result.ok) return result;
    const key = `${result.plan.hostId}|${result.plan.title.toLowerCase()}|${result.plan.startsAt}`;
    if (seen.has(key))
      return {
        row: result.row,
        ok: false,
        errors: [{ column: "title", code: "duplicate_in_file" }],
      };
    seen.add(key);
    return result;
  });
  const okCount = results.filter((r) => r.ok).length;
  return { rows: results, okCount, errorCount: results.length - okCount };
}

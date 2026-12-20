import { z } from "zod";

/**
 * Rate-limit overrides an admin may set (docs/DECISIONS.md 2026-12-19). The database applies
 * `app_settings.rate_limits` in `private.rate_limit_for`; a name that is not set uses the default.
 */

export const RATE_LIMIT_MAX = 1_000_000;

export interface RateLimitDefinition {
  name: (typeof RATE_LIMIT_NAMES)[number];
  /** The built-in limit for an ordinary user. */
  defaultLimit: number;
  window: "minute" | "hour" | "day";
}

export const RATE_LIMIT_NAMES = [
  "plan_create",
  "join",
  "msg",
  "report",
  "family_link",
  "verification",
] as const;
export type RateLimitName = (typeof RATE_LIMIT_NAMES)[number];

export const RATE_LIMITS: readonly RateLimitDefinition[] = [
  { name: "plan_create", defaultLimit: 10, window: "day" },
  { name: "join", defaultLimit: 20, window: "hour" },
  { name: "msg", defaultLimit: 10, window: "minute" },
  { name: "report", defaultLimit: 10, window: "day" },
  { name: "family_link", defaultLimit: 20, window: "day" },
  { name: "verification", defaultLimit: 5, window: "day" },
];

export const rateLimitFormSchema = z
  .object(
    Object.fromEntries(
      RATE_LIMIT_NAMES.map((name) => [name, z.string().trim().max(10).default("")]),
    ) as Record<RateLimitName, z.ZodDefault<z.ZodString>>,
  )
  .strict();

export type RateLimitFormResult =
  | { ok: true; overrides: Partial<Record<RateLimitName, number>> }
  | { ok: false; invalid: RateLimitName[] };

/** Blank = no override (the default applies). Anything else must be a whole number from 1 to 1,000,000. */
export function parseRateLimitForm(input: unknown): RateLimitFormResult {
  const parsed = rateLimitFormSchema.safeParse(input);
  if (!parsed.success) return { ok: false, invalid: [...RATE_LIMIT_NAMES] };
  const overrides: Partial<Record<RateLimitName, number>> = {};
  const invalid: RateLimitName[] = [];
  for (const name of RATE_LIMIT_NAMES) {
    const text = parsed.data[name];
    if (text === "") continue;
    const value = /^\d{1,7}$/.test(text) ? Number(text) : Number.NaN;
    if (Number.isInteger(value) && value >= 1 && value <= RATE_LIMIT_MAX) overrides[name] = value;
    else invalid.push(name);
  }
  return invalid.length > 0 ? { ok: false, invalid } : { ok: true, overrides };
}

/** Keeps overrides for names this form does not manage (set elsewhere) and replaces the managed ones. */
export function mergeRateLimitOverrides(
  current: unknown,
  managed: Partial<Record<RateLimitName, number>>,
): Record<string, number> {
  const out: Record<string, number> = {};
  if (current && typeof current === "object" && !Array.isArray(current)) {
    for (const [key, value] of Object.entries(current)) {
      if ((RATE_LIMIT_NAMES as readonly string[]).includes(key)) continue;
      if (
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= RATE_LIMIT_MAX
      )
        out[key] = value;
    }
  }
  return { ...out, ...managed };
}

/** The current overrides as form values: "" where nothing is set. */
export function rateLimitFormValues(current: unknown): Record<RateLimitName, string> {
  const source =
    current && typeof current === "object" && !Array.isArray(current)
      ? (current as Record<string, unknown>)
      : {};
  return Object.fromEntries(
    RATE_LIMIT_NAMES.map((name) => {
      const value = source[name];
      return [name, typeof value === "number" && Number.isInteger(value) ? String(value) : ""];
    }),
  ) as Record<RateLimitName, string>;
}

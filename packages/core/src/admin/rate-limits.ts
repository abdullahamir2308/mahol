/**
 * Rate-limit overrides an admin may set (docs/DECISIONS.md 2026-12-19). The database applies
 * `app_settings.rate_limits` in `private.rate_limit_for`; a name that is not set uses the default.
 *
 * The admin screen sends a PATCH (only the fields the admin changed) and the database merges it into the
 * stored object in one statement (`patch_rate_limit_overrides`), so two admins saving at once never undo
 * each other. `max` is the highest value the database accepts for that name: a limit exists to stop abuse,
 * so it can be loosened a little here but not switched off. The maxima below are repeated in that function.
 */

export interface RateLimitDefinition {
  name: (typeof RATE_LIMIT_NAMES)[number];
  /** The built-in limit for an ordinary user. */
  defaultLimit: number;
  /** The highest override the database accepts. */
  max: number;
  window: "minute" | "hour" | "day";
}

export const RATE_LIMIT_NAMES = [
  "plan_create",
  "join",
  "msg",
  "report",
  "family_link",
  "verification",
  "host_lookup",
] as const;
export type RateLimitName = (typeof RATE_LIMIT_NAMES)[number];

export const RATE_LIMITS: readonly RateLimitDefinition[] = [
  { name: "plan_create", defaultLimit: 10, max: 200, window: "day" },
  { name: "join", defaultLimit: 20, max: 100, window: "hour" },
  { name: "msg", defaultLimit: 10, max: 60, window: "minute" },
  { name: "report", defaultLimit: 10, max: 50, window: "day" },
  { name: "family_link", defaultLimit: 20, max: 100, window: "day" },
  { name: "verification", defaultLimit: 5, max: 20, window: "day" },
  { name: "host_lookup", defaultLimit: 2000, max: 10_000, window: "day" },
];

const MAX_BY_NAME = new Map<string, number>(RATE_LIMITS.map((l) => [l.name, l.max]));

/** Highest allowed override for a name, or null when the name is not one of the limits. */
export function rateLimitMax(name: string): number | null {
  return MAX_BY_NAME.get(name) ?? null;
}

/** What the admin changed: a number sets the override, `null` removes it (the default applies again). */
export type RateLimitPatch = Partial<Record<RateLimitName, number | null>>;

export type RateLimitPatchResult =
  { ok: true; patch: RateLimitPatch } | { ok: false; invalid: RateLimitName[] };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Checks a patch as the server receives it: known names only, each a whole number from 1 to the name's
 * maximum, or null. An empty patch is not valid (there is nothing to save).
 */
export function parseRateLimitPatch(input: unknown): RateLimitPatchResult {
  if (!isPlainObject(input)) return { ok: false, invalid: [] };
  const patch: RateLimitPatch = {};
  const invalid: RateLimitName[] = [];
  let unknownName = false;
  for (const [key, value] of Object.entries(input)) {
    const max = rateLimitMax(key);
    if (max === null) {
      unknownName = true;
      continue;
    }
    const name = key as RateLimitName;
    if (value === null) patch[name] = null;
    else if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max)
      patch[name] = value;
    else invalid.push(name);
  }
  if (unknownName || invalid.length > 0 || Object.keys(patch).length === 0)
    return { ok: false, invalid: RATE_LIMIT_NAMES.filter((n) => invalid.includes(n)) };
  return { ok: true, patch };
}

/**
 * Turns the form into a patch of only the fields that changed from what was loaded. A blank field that had
 * a value removes the override; a field left as it was is not sent at all (so a stored value above today's
 * maximum, set by a seed or an older version, is left alone unless the admin edits that very field).
 */
export function rateLimitPatchFromForm(
  initial: Record<RateLimitName, string>,
  values: Record<RateLimitName, string>,
): { patch: RateLimitPatch; invalid: RateLimitName[] } {
  const patch: RateLimitPatch = {};
  const invalid: RateLimitName[] = [];
  for (const { name, max } of RATE_LIMITS) {
    const text = values[name].trim();
    if (text === initial[name].trim()) continue;
    if (text === "") {
      patch[name] = null;
      continue;
    }
    const value = /^\d{1,7}$/.test(text) ? Number(text) : Number.NaN;
    if (Number.isInteger(value) && value >= 1 && value <= max) patch[name] = value;
    else invalid.push(name);
  }
  return { patch, invalid };
}

/** The current overrides as form values: "" where nothing is set. */
export function rateLimitFormValues(current: unknown): Record<RateLimitName, string> {
  const source = isPlainObject(current) ? current : {};
  return Object.fromEntries(
    RATE_LIMIT_NAMES.map((name) => {
      const value = source[name];
      return [name, typeof value === "number" && Number.isInteger(value) ? String(value) : ""];
    }),
  ) as Record<RateLimitName, string>;
}

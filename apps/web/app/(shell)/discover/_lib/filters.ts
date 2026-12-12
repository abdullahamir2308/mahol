import { isWallDate } from "@mahol/ui/lib/datetime";
import {
  dayWindow,
  presetWindow,
  upcomingWindow,
  type DateWindow,
  type WhenPreset,
} from "./date-range";

/**
 * Discover filters live in the URL (`/discover?city=lahore&category=hiking&when=weekend`) so a filtered
 * view can be shared and the back button restores it. Everything read from the URL is untrusted:
 * unknown or malformed values are dropped, never thrown on.
 */

export const WHEN_PRESETS = ["weekend", "next-week"] as const satisfies readonly WhenPreset[];
export const DISCOVER_PATH = "/discover";

export interface DiscoverFilters {
  /** City slug. Null = the viewer's profile city. */
  city: string | null;
  /** Category slug. Null = all categories. */
  category: string | null;
  /** Preset window. Never set together with `date`. */
  when: WhenPreset | null;
  /** A single Karachi calendar day, "YYYY-MM-DD". */
  date: string | null;
}

export const NO_FILTERS: DiscoverFilters = { city: null, category: null, when: null, date: null };

export type RawSearchParams = Record<string, string | string[] | undefined>;

const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;

function first(value: string | string[] | undefined): string | null {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === "string" ? v : null;
}

function slug(value: string | string[] | undefined): string | null {
  const v = first(value);
  return v !== null && SLUG.test(v) ? v : null;
}

function isPreset(value: string | null): value is WhenPreset {
  return value !== null && (WHEN_PRESETS as readonly string[]).includes(value);
}

/** Dates this far out are noise (typos, crawlers); the DB would answer "nothing" anyway. */
const MIN_YEAR = 2020;
const MAX_YEAR = 2100;

function wallDate(value: string | string[] | undefined): string | null {
  const v = first(value);
  if (v === null || !isWallDate(v)) return null;
  const year = Number(v.slice(0, 4));
  return year >= MIN_YEAR && year <= MAX_YEAR ? v : null;
}

export function parseDiscoverFilters(raw: RawSearchParams): DiscoverFilters {
  const date = wallDate(raw.date);
  const when = first(raw.when);
  return {
    city: slug(raw.city),
    category: slug(raw.category),
    // A specific day wins over a preset.
    when: date === null && isPreset(when) ? when : null,
    date,
  };
}

/** Stable query string (fixed key order, defaults omitted), without the leading "?". */
export function serializeFilters(filters: DiscoverFilters): string {
  const params = new URLSearchParams();
  if (filters.city) params.set("city", filters.city);
  if (filters.category) params.set("category", filters.category);
  if (filters.date) params.set("date", filters.date);
  else if (filters.when) params.set("when", filters.when);
  return params.toString();
}

export function discoverHref(filters: DiscoverFilters): string {
  const query = serializeFilters(filters);
  return query ? `${DISCOVER_PATH}?${query}` : DISCOVER_PATH;
}

/** Applies a change. Choosing a preset clears the date and vice versa. */
export function withFilter(
  filters: DiscoverFilters,
  patch: Partial<DiscoverFilters>,
): DiscoverFilters {
  const next = { ...filters, ...patch };
  if (patch.date) next.when = null;
  else if (patch.when) next.date = null;
  return next;
}

/** Category, preset or day chosen (the city is the scope, not a filter). */
export function hasActiveFilters(filters: DiscoverFilters): boolean {
  return filters.category !== null || filters.when !== null || filters.date !== null;
}

/** Keeps the city, drops everything else ("Clear filters"). */
export function clearFilters(filters: DiscoverFilters): DiscoverFilters {
  return { ...NO_FILTERS, city: filters.city };
}

/** The time window for the current filters; null when the chosen day is already over. */
export function windowFor(filters: DiscoverFilters, now: Date): DateWindow | null {
  if (filters.date) return dayWindow(filters.date, now);
  if (filters.when) return presetWindow(filters.when, now);
  return upcomingWindow(now);
}

/** Resolve a slug against a list; returns the match or null. */
export function findBySlug<T extends { slug: string }>(
  list: readonly T[],
  value: string | null,
): T | null {
  return value ? (list.find((item) => item.slug === value) ?? null) : null;
}

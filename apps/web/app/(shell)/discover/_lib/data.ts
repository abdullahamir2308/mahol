import {
  discoverPlans,
  getPublicProfiles,
  toMaholDbError,
  type DiscoverPlan,
  type MaholClient,
  type PublicProfile,
} from "@mahol/db";
import type { Locale } from "@mahol/i18n";
import { findBySlug, windowFor, type DiscoverFilters } from "./filters";

/** Plans per request. Small enough for a fast first paint on a phone, big enough to fill a screen. */
export const PAGE_SIZE = 12;

export interface RefItem {
  id: string;
  slug: string;
  /** Name in the viewer's language. */
  name: string;
}

function localName(row: { name_en: string; name_ur: string }, locale: Locale): string {
  return locale === "ur" ? row.name_ur : row.name_en;
}

/** Live cities (reference data, readable by everyone). */
export async function loadCities(client: MaholClient, locale: Locale): Promise<RefItem[]> {
  const { data, error } = await client
    .from("cities")
    .select("id, slug, name_en, name_ur")
    .eq("is_live", true)
    .order("name_en");
  if (error) throw toMaholDbError(error);
  return (data ?? []).map((c) => ({ id: c.id, slug: c.slug, name: localName(c, locale) }));
}

/** Live categories in display order. */
export async function loadCategories(client: MaholClient, locale: Locale): Promise<RefItem[]> {
  const { data, error } = await client
    .from("categories")
    .select("id, slug, name_en, name_ur")
    .eq("is_live", true)
    .order("sort")
    .order("name_en");
  if (error) throw toMaholDbError(error);
  return (data ?? []).map((c) => ({ id: c.id, slug: c.slug, name: localName(c, locale) }));
}

/** The signed-in user's own profile city (the raw `profiles` row is readable by its owner). */
export async function loadProfileCityId(
  client: MaholClient,
  userId: string,
): Promise<string | null> {
  const { data, error } = await client
    .from("profiles")
    .select("city_id")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw toMaholDbError(error);
  return data?.city_id ?? null;
}

/** `?city=` wins, then the profile city, then the first live city. */
export function pickCity(
  cities: readonly RefItem[],
  requestedSlug: string | null,
  profileCityId: string | null,
): RefItem | null {
  return (
    findBySlug(cities, requestedSlug) ??
    cities.find((c) => c.id === profileCityId) ??
    cities[0] ??
    null
  );
}

export interface DiscoverContext {
  cities: RefItem[];
  categories: RefItem[];
  /** The city being browsed; null only when no city is live. */
  city: RefItem | null;
}

export async function loadDiscoverContext(
  client: MaholClient,
  userId: string,
  locale: Locale,
  filters: DiscoverFilters,
): Promise<DiscoverContext> {
  const [cities, categories, profileCityId] = await Promise.all([
    loadCities(client, locale),
    loadCategories(client, locale),
    // The profile is only needed when the URL doesn't name a city.
    filters.city ? Promise.resolve(null) : loadProfileCityId(client, userId),
  ]);
  return { cities, categories, city: pickCity(cities, filters.city, profileCityId) };
}

export interface PlansPage {
  items: DiscoverPlan[];
  nextCursor: string | null;
  hosts: Map<string, PublicProfile>;
}

const EMPTY_PAGE: PlansPage = { items: [], nextCursor: null, hosts: new Map() };

/**
 * One page of plans for the filters. RLS removes anything the viewer's audience excludes.
 * Returns an empty page when there is no city or the chosen day is already over.
 */
export async function loadPlansPage(
  client: MaholClient,
  context: DiscoverContext,
  filters: DiscoverFilters,
  cursor: string | null,
  now: Date = new Date(),
): Promise<PlansPage> {
  const window = windowFor(filters, now);
  if (!context.city || !window) return EMPTY_PAGE;

  const category = findBySlug(context.categories, filters.category);
  // A category slug that doesn't exist matches nothing (don't silently show everything).
  if (filters.category && !category) return EMPTY_PAGE;

  const page = await discoverPlans(
    client,
    {
      cityId: context.city.id,
      categoryId: category?.id ?? null,
      from: window.from,
      to: window.to,
      cursor,
      limit: PAGE_SIZE,
    },
    now,
  );
  const hosts = await getPublicProfiles(
    client,
    page.items.map((p) => p.host_id),
  );
  return { items: page.items, nextCursor: page.nextCursor, hosts };
}

import {
  discoverPlans,
  getPublicProfiles,
  listPlansElsewhere,
  toMaholDbError,
  type DiscoverPlan,
  type MaholClient,
  type PlanElsewhere,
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

/** A city, with whether it is open: a closed one keeps its name and its plans, but nothing new starts there. */
export interface CityItem extends RefItem {
  isOpen: boolean;
}

const CITY_COLUMNS = "id, slug, name_en, name_ur, is_live";
interface CityRow {
  id: string;
  slug: string;
  name_en: string;
  name_ur: string;
  is_live: boolean;
}

function cityItem(row: CityRow | null | undefined, locale: Locale): CityItem | null {
  return row
    ? { id: row.id, slug: row.slug, name: localName(row, locale), isOpen: row.is_live }
    : null;
}

/** One city by its slug or id, open or closed. */
export async function loadCity(
  client: MaholClient,
  locale: Locale,
  by: { slug: string } | { id: string },
): Promise<CityItem | null> {
  const query = client.from("cities").select(CITY_COLUMNS);
  const { data, error } = await (
    "slug" in by ? query.eq("slug", by.slug) : query.eq("id", by.id)
  ).maybeSingle();
  if (error) throw toMaholDbError(error);
  return cityItem(data, locale);
}

/** The first open city, focus cities first: for the rare account without a city. */
async function loadDefaultCity(client: MaholClient, locale: Locale): Promise<CityItem | null> {
  const { data, error } = await client
    .from("cities")
    .select(CITY_COLUMNS)
    .eq("is_live", true)
    .order("is_focus", { ascending: false })
    .order("name_en")
    .limit(1)
    .maybeSingle();
  if (error) throw toMaholDbError(error);
  return cityItem(data, locale);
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

/** The signed-in user's own city (the raw `profiles` row is readable by its owner). */
async function loadProfileCity(
  client: MaholClient,
  userId: string,
  locale: Locale,
): Promise<CityItem | null> {
  const { data, error } = await client
    .from("profiles")
    .select(`city:cities(${CITY_COLUMNS})`)
    .eq("id", userId)
    .maybeSingle();
  if (error) throw toMaholDbError(error);
  return cityItem(data?.city, locale);
}

/** `?city=` wins, then the profile city, then a focus city. */
async function loadBrowsedCity(
  client: MaholClient,
  userId: string,
  locale: Locale,
  slug: string | null,
): Promise<CityItem | null> {
  return (
    (slug ? await loadCity(client, locale, { slug }) : null) ??
    (await loadProfileCity(client, userId, locale)) ??
    (await loadDefaultCity(client, locale))
  );
}

export interface DiscoverContext {
  categories: RefItem[];
  /** The city being browsed; null only when no city is open. */
  city: CityItem | null;
}

export async function loadDiscoverContext(
  client: MaholClient,
  userId: string,
  locale: Locale,
  filters: DiscoverFilters,
): Promise<DiscoverContext> {
  const [categories, city] = await Promise.all([
    loadCategories(client, locale),
    loadBrowsedCity(client, userId, locale, filters.city),
  ]);
  return { categories, city };
}

/** Plans in other cities, for an empty or closed one, and the hosts the viewer may see. */
export async function loadElsewhere(
  client: MaholClient,
  cityId: string,
): Promise<{ plans: PlanElsewhere[]; hosts: Map<string, PublicProfile> }> {
  const plans = await listPlansElsewhere(client, cityId, 6);
  const hosts = await getPublicProfiles(
    client,
    plans.map((p) => p.host_id),
  );
  return { plans, hosts };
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

import type { Database } from "./database.types";
import { isUuid, type MaholClient } from "./client";
import type { DiscoverPlan } from "./discover";
import { toMaholDbError } from "./errors";

/** "My city isn't listed": saves (or replaces) the caller's own request. Works during sign-up. */
export async function requestCity(
  client: MaholClient,
  name: string,
  nearestCityId: string,
): Promise<void> {
  const { error } = await client.rpc("request_city", {
    p_name: name,
    p_nearest_city_id: nearestCityId,
  });
  if (error) throw toMaholDbError(error);
}

/** A plan in another city, with that city's name. */
export type PlanElsewhere = DiscoverPlan & {
  city_slug: string;
  city_name_en: string;
  city_name_ur: string;
};

/**
 * The soonest plans outside a city: same province or region first, then focus cities, then the rest. Runs with
 * the caller's rights, so audience, block and account rules are the row-level ones Discover uses.
 */
export async function listPlansElsewhere(
  client: MaholClient,
  cityId: string,
  limit = 6,
): Promise<PlanElsewhere[]> {
  if (!isUuid(cityId)) return [];
  const { data, error } = await client.rpc("list_plans_elsewhere", {
    p_city_id: cityId,
    p_limit: limit,
  });
  if (error) throw toMaholDbError(error);
  // The generated type can't say which columns of a function are null; they are the ones of `plans`.
  return (data ?? []) as PlanElsewhere[];
}

/** One name people asked for (admins only). `nearest_city_id` is null when that city was removed. */
export type CityRequestRow = Omit<
  Database["public"]["Functions"]["admin_list_city_requests"]["Returns"][number],
  "nearest_city_id"
> & { nearest_city_id: string | null };

export async function adminListCityRequests(client: MaholClient): Promise<CityRequestRow[]> {
  const { data, error } = await client.rpc("admin_list_city_requests");
  if (error) throw toMaholDbError(error);
  return data ?? [];
}

/** Returns how many requests were removed. */
export async function adminDismissCityRequests(client: MaholClient, key: string): Promise<number> {
  const { data, error } = await client.rpc("admin_dismiss_city_requests", { p_name_key: key });
  if (error) throw toMaholDbError(error);
  return data ?? 0;
}

/** Adds an open city and closes the requests it answers. Returns its id. */
export async function adminAddCity(
  client: MaholClient,
  city: {
    nameEn: string;
    nameUr: string;
    region: string;
    aliases: string[];
    requestKey: string | null;
  },
): Promise<string> {
  const { data, error } = await client.rpc("admin_add_city", {
    p_name_en: city.nameEn,
    p_name_ur: city.nameUr,
    p_region: city.region,
    p_aliases: city.aliases,
    ...(city.requestKey ? { p_request_key: city.requestKey } : {}),
  });
  if (error) throw toMaholDbError(error);
  return data as string;
}

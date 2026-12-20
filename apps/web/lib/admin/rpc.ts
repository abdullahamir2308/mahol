import type { BulkPlanPayload } from "@mahol/core";
import { MaholDbError, toMaholDbError, type Database, type MaholClient } from "@mahol/db";

/**
 * Wrappers for the W2.6 database functions (supabase/migrations/20261220100000_p2_admin_console.sql).
 * Each runs as the signed-in user, and the function checks the role itself. Never call these with a
 * privileged key.
 */

type Fns = Database["public"]["Functions"];
export type HostRow = Fns["ambassador_find_hosts"]["Returns"][number];
export type UserSearchRow = Fns["admin_search_users"]["Returns"][number];
export type PlanSearchRow = Fns["admin_search_plans"]["Returns"][number];
export type WeekendCountRow = Fns["admin_weekend_plan_counts"]["Returns"][number];

function unwrap<T>(res: {
  data: T | null;
  error: { message: string; code?: string | null; details?: string | null } | null;
}): T {
  if (res.error) throw toMaholDbError(res.error);
  if (res.data === null) throw new MaholDbError("unknown", "Empty RPC response", null, null);
  return res.data;
}

/** Creates (and by default publishes) a plan for a verified host. Returns the new plan id. */
export async function createPlanForHost(
  client: MaholClient,
  plan: BulkPlanPayload,
): Promise<string> {
  const row = unwrap(
    await client.rpc("create_plan_for_host", {
      p_host_id: plan.hostId,
      p_category_id: plan.categoryId,
      p_city_id: plan.cityId,
      p_title: plan.title,
      p_starts_at: plan.startsAt,
      p_audience: plan.audience,
      p_capacity: plan.capacity,
      p_cost_per_person_pkr: plan.costPerPersonPkr,
      p_join_mode: plan.joinMode,
      p_skill_level: plan.skillLevel,
      p_publish: true,
      ...(plan.description ? { p_description: plan.description } : {}),
      ...(plan.endsAt ? { p_ends_at: plan.endsAt } : {}),
      ...(plan.areaName ? { p_area_name: plan.areaName } : {}),
      ...(plan.meetingPoint ? { p_meeting_point_text: plan.meetingPoint } : {}),
      ...(plan.mapsUrl ? { p_maps_url: plan.mapsUrl } : {}),
      ...(plan.costNote ? { p_cost_note: plan.costNote } : {}),
    }),
  );
  return row.id;
}

export async function findHosts(
  client: MaholClient,
  args: {
    query?: string;
    phones?: readonly string[];
    ids?: readonly string[];
    limit?: number;
  } = {},
): Promise<HostRow[]> {
  return unwrap(
    await client.rpc("ambassador_find_hosts", {
      p_limit: args.limit ?? 50,
      ...(args.query ? { p_query: args.query } : {}),
      ...(args.phones ? { p_phones: [...args.phones] } : {}),
      ...(args.ids ? { p_ids: [...args.ids] } : {}),
    }),
  );
}

export async function searchUsers(
  client: MaholClient,
  args: {
    query?: string;
    role?: Database["public"]["Enums"]["user_role"];
    status?: Database["public"]["Enums"]["account_status"];
    ids?: readonly string[];
    limit?: number;
  } = {},
): Promise<UserSearchRow[]> {
  return unwrap(
    await client.rpc("admin_search_users", {
      p_limit: args.limit ?? 50,
      ...(args.query ? { p_query: args.query } : {}),
      ...(args.role ? { p_role: args.role } : {}),
      ...(args.status ? { p_status: args.status } : {}),
      ...(args.ids ? { p_ids: [...args.ids] } : {}),
    }),
  );
}

export async function searchPlans(
  client: MaholClient,
  args: {
    query?: string;
    status?: Database["public"]["Enums"]["plan_status"];
    cityId?: string;
    ids?: readonly string[];
    limit?: number;
  } = {},
): Promise<PlanSearchRow[]> {
  return unwrap(
    await client.rpc("admin_search_plans", {
      p_limit: args.limit ?? 50,
      ...(args.query ? { p_query: args.query } : {}),
      ...(args.status ? { p_status: args.status } : {}),
      ...(args.cityId ? { p_city_id: args.cityId } : {}),
      ...(args.ids ? { p_ids: [...args.ids] } : {}),
    }),
  );
}

export async function weekendPlanCounts(
  client: MaholClient,
  from: Date,
  to: Date,
): Promise<WeekendCountRow[]> {
  return unwrap(
    await client.rpc("admin_weekend_plan_counts", {
      p_from: from.toISOString(),
      p_to: to.toISOString(),
    }),
  );
}

export async function setRateLimitOverrides(
  client: MaholClient,
  overrides: Record<string, number>,
): Promise<void> {
  unwrap(await client.rpc("set_rate_limit_overrides", { p_overrides: overrides }));
}

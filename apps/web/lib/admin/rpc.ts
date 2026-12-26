import type { BulkPlanPayload } from "@mahol/core";
import { MaholDbError, toMaholDbError, type Database, type MaholClient } from "@mahol/db";

/**
 * Wrappers for the W2.6 database functions (supabase/migrations/20261220100000_p2_admin_console.sql).
 * Each runs as the signed-in user, and the function checks the role itself. Never call these with a
 * privileged key.
 */

type Fns = Database["public"]["Functions"];
/**
 * A host from `ambassador_find_hosts`. The generated type marks every column of a table function as
 * non-null; these can be null: the name and gender when the host hides from men (`name_hidden`), and
 * `matched_phone` / `matched_email` unless the lookup was by phone / address.
 */
export type HostRow = Omit<
  Fns["ambassador_find_hosts"]["Returns"][number],
  | "first_name"
  | "last_initial"
  | "gender"
  | "city_id"
  | "phone_last4"
  | "matched_phone"
  | "email_hint"
  | "matched_email"
> & {
  first_name: string | null;
  last_initial: string | null;
  gender: Database["public"]["Enums"]["gender"] | null;
  city_id: string | null;
  phone_last4: string | null;
  matched_phone: string | null;
  email_hint: string | null;
  matched_email: string | null;
};
export type UserSearchRow = Fns["admin_search_users"]["Returns"][number];
export type PlanSearchRow = Fns["admin_search_plans"]["Returns"][number];
export type WeekendCountRow = Fns["admin_weekend_plan_counts"]["Returns"][number];
export type VerificationPathsRow = Fns["admin_view_verification"]["Returns"][number];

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

/**
 * One call for everything asked: by name, by phones and e-mail addresses (at most 200 each; each distinct
 * one counts against the caller's daily lookup limit) and/or by ids.
 */
export async function findHosts(
  client: MaholClient,
  args: {
    query?: string;
    phones?: readonly string[];
    emails?: readonly string[];
    ids?: readonly string[];
    limit?: number;
  } = {},
): Promise<HostRow[]> {
  const rows = unwrap(
    await client.rpc("ambassador_find_hosts", {
      p_limit: args.limit ?? 50,
      ...(args.query ? { p_query: args.query } : {}),
      ...(args.phones ? { p_phones: [...args.phones] } : {}),
      ...(args.emails ? { p_emails: [...args.emails] } : {}),
      ...(args.ids ? { p_ids: [...args.ids] } : {}),
    }),
  );
  return rows as HostRow[];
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

/**
 * Changes some rate-limit overrides: a number sets one, null removes it, names not in the patch keep their
 * value. The database merges the patch into the stored object itself (admin only, audited).
 */
export async function patchRateLimitOverrides(
  client: MaholClient,
  patch: Record<string, number | null>,
): Promise<void> {
  unwrap(await client.rpc("patch_rate_limit_overrides", { p_patch: patch }));
}

/**
 * Opens one pending verification: returns where its three files are stored, and writes the audit row
 * (`verification.view`) in the same call. Staff only (moderator or admin).
 */
export async function viewVerification(
  client: MaholClient,
  verificationId: string,
): Promise<{ front: string; back: string; selfie: string }> {
  const rows = unwrap(
    await client.rpc("admin_view_verification", { p_verification_id: verificationId }),
  );
  const row = rows[0];
  if (!row) throw new MaholDbError("unknown", "Empty RPC response", null, null);
  return { front: row.front_path, back: row.back_path, selfie: row.selfie_path };
}

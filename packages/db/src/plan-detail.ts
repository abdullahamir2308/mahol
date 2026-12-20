import { isUuid, type MaholClient } from "./client";
import { toMaholDbError } from "./errors";

export const PLAN_DETAIL_COLUMNS =
  "id, host_id, category_id, city_id, title, description, starts_at, ends_at, is_multi_day, area_name, capacity, spots_taken, waitlist_count, cost_per_person_pkr, cost_note, audience, join_mode, skill_level, status, cover_path, cover_preset, cover_color, created_at, updated_at" as const;

const MEMBER_COLUMNS = "id, plan_id, user_id, role, status, requested_at, decided_at" as const;

/** `get_public_profiles` takes at most this many ids per call. */
export const PUBLIC_PROFILES_BATCH = 50;

/**
 * Batch-load public profiles through the `get_public_profiles` RPC (the `public_profiles` view is
 * not readable by clients). It only returns people the viewer has a relationship with (self, hosts
 * of plans they can see, approved co-members, people on their own plans) and applies each
 * person's privacy (hide_from_men, photo rules). Anyone else, banned or deleted is simply absent
 * from the result: render "This profile isn't available" or an anonymous member.
 */
export async function getPublicProfiles(client: MaholClient, userIds: readonly string[]) {
  const ids = [...new Set(userIds)].filter(isUuid);
  const profiles = new Map<string, PublicProfile>();
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += PUBLIC_PROFILES_BATCH) {
    batches.push(ids.slice(i, i + PUBLIC_PROFILES_BATCH));
  }
  const results = await Promise.all(
    batches.map((batch) => client.rpc("get_public_profiles", { p_ids: batch })),
  );
  for (const { data, error } of results) {
    if (error) throw toMaholDbError(error);
    // Generated RPC types mark every column non-null; the function can return nulls (avatar_path, bio…).
    for (const p of (data ?? []) as PublicProfile[]) profiles.set(p.id, p);
  }
  return profiles;
}

export type PublicProfile = {
  id: string;
  first_name: string | null;
  last_initial: string | null;
  city_id: string | null;
  bio: string | null;
  avatar_path: string | null;
  is_verified_host: boolean;
  /** Only your own (and admins') profile carries the number; everyone else gets the band. */
  reliability_score: number | null;
  /** What other people see: 'new', 'reliable', 'very_reliable', or null (no badge). */
  reliability_band: string | null;
};

export interface PlanDetailOptions {
  /** The signed-in user's id, to resolve their own membership. */
  viewerId?: string | null;
}

/**
 * Everything the plan page needs, or null when the plan doesn't exist OR the viewer may not see
 * it (audience rules, drafts). The two cases are deliberately indistinguishable.
 *
 * - `members`: what RLS lets the viewer see (host: everyone; approved member: approved roster;
 *   others: only their own row).
 * - `meetingPoint`: exact meeting point; null unless the viewer is the host or approved.
 */
export async function getPlanDetail(
  client: MaholClient,
  planId: string,
  options: PlanDetailOptions = {},
) {
  if (!isUuid(planId)) return null;

  const { data: plan, error } = await client
    .from("plans")
    .select(PLAN_DETAIL_COLUMNS)
    .eq("id", planId)
    .maybeSingle();
  if (error) throw toMaholDbError(error);
  if (!plan) return null;

  const [membersRes, privateRes] = await Promise.all([
    client
      .from("plan_members")
      .select(MEMBER_COLUMNS)
      .eq("plan_id", planId)
      .order("requested_at", { ascending: true }),
    client
      .from("plan_private")
      .select("meeting_point_text, maps_url")
      .eq("plan_id", planId)
      .maybeSingle(),
  ]);
  if (membersRes.error) throw toMaholDbError(membersRes.error);
  if (privateRes.error) throw toMaholDbError(privateRes.error);

  const memberRows = membersRes.data ?? [];
  const profiles = await getPublicProfiles(client, [
    plan.host_id,
    ...memberRows.map((m) => m.user_id),
  ]);

  const members = memberRows.map((m) => ({ ...m, profile: profiles.get(m.user_id) ?? null }));
  const viewerId = options.viewerId ?? null;

  return {
    plan,
    host: profiles.get(plan.host_id) ?? null,
    members,
    approvedCount: members.filter((m) => m.status === "approved" && m.role === "member").length,
    viewerMembership: viewerId ? (members.find((m) => m.user_id === viewerId) ?? null) : null,
    isHost: viewerId !== null && viewerId === plan.host_id,
    meetingPoint: privateRes.data ?? null,
  };
}

export type PlanDetail = NonNullable<Awaited<ReturnType<typeof getPlanDetail>>>;

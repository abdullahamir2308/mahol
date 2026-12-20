import { toMaholDbError, type MaholClient } from "@mahol/db";

export interface FollowState {
  following: boolean;
  /** True when the viewer shares a plan or a crew with this person, which is what following needs. */
  canFollow: boolean;
}

/**
 * Whether to offer "Follow" on someone's profile. The database allows following only people you were
 * approved with in a plan, or share a crew with (`follows` insert policy); this reads the same facts
 * the viewer is allowed to see (RLS shows them only the rosters and crews they are part of), so the
 * button is not offered where it could only fail. The policy still decides when it is pressed.
 */
export async function loadFollowState(
  client: MaholClient,
  viewerId: string,
  targetId: string,
): Promise<FollowState> {
  if (viewerId === targetId) return { following: false, canFollow: false };
  const [follow, shared, crews] = await Promise.all([
    client
      .from("follows")
      .select("id")
      .eq("follower_id", viewerId)
      .eq("followee_id", targetId)
      .maybeSingle(),
    client
      .from("plan_members")
      .select("plan_id")
      .eq("user_id", targetId)
      .eq("status", "approved")
      .limit(1),
    client.from("crew_members").select("crew_id").eq("user_id", targetId).limit(1),
  ]);
  for (const result of [follow, shared, crews]) {
    if (result.error) throw toMaholDbError(result.error);
  }
  const following = follow.data !== null;
  return {
    following,
    canFollow: following || (shared.data?.length ?? 0) > 0 || (crews.data?.length ?? 0) > 0,
  };
}

import { displayName } from "@/app/p/[id]/_lib/display";
import { planPhase, type PlanPhase } from "@mahol/core";
import { getPlanDetail, toMaholDbError, type MaholClient, type PlanStatus } from "@mahol/db";

export interface AfterAttendee {
  userId: string;
  /** "Maryam K.", or null when the profile is hidden from the viewer. */
  name: string | null;
  /** true came, false no-show, null not marked yet. */
  attended: boolean | null;
}

export interface AfterPerson {
  userId: string;
  name: string;
  isHost: boolean;
  following: boolean;
}

export interface RatingSummary {
  count: number;
  average: number | null;
  comments: string[];
}

export interface AfterPlan {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  status: PlanStatus;
  categoryId: string;
  categorySlug: string | null;
  coverPath: string | null;
  coverPreset: string | null;
  coverColor: string | null;
}

export type AfterData =
  /** Missing, hidden, or not a participant: all look the same on purpose. */
  | { kind: "unavailable" }
  | {
      kind: "ready";
      plan: AfterPlan;
      role: "host" | "member";
      phase: PlanPhase;
      /** Approved members and their attendance, for the host to mark. Empty for members. */
      attendees: AfterAttendee[];
      /** The viewer's own attendance as the host marked it (members only). */
      myAttended: boolean | null;
      /** The viewer's own rating, if they sent one. */
      myRating: { score: number; comment: string | null } | null;
      /** How the plan was rated (host only). */
      summary: RatingSummary | null;
      /** Others from this plan the viewer can follow. */
      people: AfterPerson[];
      /** The crew made from this plan, when the viewer is in it. */
      crew: { id: string; name: string } | null;
    };

/** Everything S12 shows, for a host or an approved member of the plan. */
export async function loadAfterPlan(
  client: MaholClient,
  viewerId: string,
  planId: string,
  now: Date = new Date(),
): Promise<AfterData> {
  const detail = await getPlanDetail(client, planId, { viewerId });
  if (!detail) return { kind: "unavailable" };
  const mine = detail.viewerMembership;
  const role = detail.isHost
    ? "host"
    : mine?.role === "member" && mine.status === "approved"
      ? "member"
      : null;
  if (!role) return { kind: "unavailable" };

  const { plan } = detail;
  const phase = planPhase({ startsAt: plan.starts_at, endsAt: plan.ends_at }, now);
  const joiners = detail.members.filter((m) => m.role === "member" && m.status === "approved");
  const others = [
    ...(role === "member" && detail.host
      ? [{ userId: plan.host_id, profile: detail.host, isHost: true }]
      : []),
    ...joiners
      .filter((m) => m.user_id !== viewerId)
      .map((m) => ({ userId: m.user_id, profile: m.profile, isHost: false })),
  ];
  const otherIds = others.map((o) => o.userId);

  const [category, attendance, rating, summary, follows, crew] = await Promise.all([
    client.from("categories").select("slug").eq("id", plan.category_id).maybeSingle(),
    // The host reads every row; an approved member reads the approved roster (RLS).
    client
      .from("plan_members")
      .select("user_id, attended")
      .eq("plan_id", planId)
      .eq("role", "member")
      .eq("status", "approved"),
    role === "member"
      ? client
          .from("ratings")
          .select("score, comment")
          .eq("plan_id", planId)
          .eq("rater_id", viewerId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    role === "host"
      ? client.rpc("get_plan_rating_summary", { p_plan_id: planId })
      : Promise.resolve({ data: null, error: null }),
    otherIds.length > 0
      ? client
          .from("follows")
          .select("followee_id")
          .eq("follower_id", viewerId)
          .in("followee_id", otherIds)
      : Promise.resolve({ data: [] as { followee_id: string }[], error: null }),
    // Only crew members can read a crew: no row means "not in one" (or none exists yet).
    client
      .from("crews")
      .select("id, name")
      .eq("created_from_plan_id", planId)
      .maybeSingle(),
  ]);
  for (const result of [category, attendance, rating, summary, follows, crew]) {
    if (result.error) throw toMaholDbError(result.error);
  }

  const attendedBy = new Map(
    (attendance.data ?? []).map((row) => [row.user_id, row.attended] as const),
  );
  const followed = new Set((follows.data ?? []).map((row) => row.followee_id));
  const summaryRow = Array.isArray(summary.data) ? summary.data[0] : null;

  return {
    kind: "ready",
    plan: {
      id: plan.id,
      title: plan.title,
      startsAt: plan.starts_at,
      endsAt: plan.ends_at,
      status: plan.status,
      categoryId: plan.category_id,
      categorySlug: category.data?.slug ?? null,
      coverPath: plan.cover_path,
      coverPreset: plan.cover_preset,
      coverColor: plan.cover_color,
    },
    role,
    phase,
    attendees:
      role === "host"
        ? joiners.map((m) => ({
            userId: m.user_id,
            name: displayName(m.profile),
            attended: attendedBy.get(m.user_id) ?? null,
          }))
        : [],
    myAttended: role === "member" ? (attendedBy.get(viewerId) ?? null) : null,
    myRating: rating.data ? { score: rating.data.score, comment: rating.data.comment } : null,
    summary:
      role === "host"
        ? {
            count: summaryRow?.ratings_count ?? 0,
            average: summaryRow?.average_score != null ? Number(summaryRow.average_score) : null,
            comments: summaryRow?.comments ?? [],
          }
        : null,
    // A person who can't be named (hidden profile) can't be followed from here.
    people: others.flatMap((o) => {
      const name = displayName(o.profile);
      return name
        ? [{ userId: o.userId, name, isHost: o.isHost, following: followed.has(o.userId) }]
        : [];
    }),
    crew: crew.data ? { id: crew.data.id, name: crew.data.name } : null,
  };
}

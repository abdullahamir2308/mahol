import {
  getPlanDetail,
  getPublicPlan,
  toMaholDbError,
  type MaholClient,
  type MemberStatus,
  type PlanDetail,
} from "@mahol/db";
import type { Locale } from "@mahol/i18n";
import type { AvatarPerson } from "@mahol/ui";
import { getAnonPublicPlan } from "./anon";
import { fromPlanDetail, fromPublicPlan, safeMapsUrl, type PlanView } from "./view";

export interface Viewer {
  signedIn: boolean;
  isHost: boolean;
  /** The viewer's own membership row, if any. */
  membership: MemberStatus | null;
}

export interface MeetingPoint {
  text: string | null;
  mapsUrl: string | null;
}

export type PlanPageData =
  /** Missing, draft, or excluded by the audience rules: all look the same on purpose. */
  | { kind: "unavailable" }
  /** A women_only/men_only plan seen by someone whose gender isn't known (logged out, or not onboarded). */
  | { kind: "restricted"; audience: "men_only" | "women_only"; signedIn: boolean }
  | {
      kind: "plan";
      view: PlanView;
      viewer: Viewer;
      /** Approved members (first names) for host and members; empty for everyone else. */
      people: AvatarPerson[];
      goingTotal: number;
      /** Host and approved members only. */
      meeting: MeetingPoint | null;
    };

async function refName(
  client: MaholClient,
  table: "cities" | "categories",
  id: string,
  locale: Locale,
): Promise<{ name: string; slug: string }> {
  const { data, error } = await client
    .from(table)
    .select("slug, name_en, name_ur")
    .eq("id", id)
    .maybeSingle();
  if (error) throw toMaholDbError(error);
  if (!data) return { name: "", slug: "" };
  return { name: locale === "ur" ? data.name_ur : data.name_en, slug: data.slug };
}

function fromDetail(
  detail: PlanDetail,
  names: { category: string; categorySlug: string; city: string },
): PlanPageData {
  const view = fromPlanDetail(detail, names);
  const membership = detail.viewerMembership?.status ?? null;
  const isHost = detail.isHost;
  const inside = isHost || membership === "approved";

  const approved = detail.members.filter((m) => m.status === "approved" && m.role === "member");
  const people: AvatarPerson[] = inside
    ? approved.flatMap((m) =>
        // Profiles hidden from this viewer are absent: they still count toward the total.
        m.profile?.first_name ? [{ id: m.user_id, name: m.profile.first_name }] : [],
      )
    : [];

  const point = detail.meetingPoint;
  return {
    kind: "plan",
    view,
    viewer: { signedIn: true, isHost, membership },
    people,
    goingTotal: inside ? approved.length : 0,
    meeting:
      inside && point
        ? { text: point.meeting_point_text, mapsUrl: safeMapsUrl(point.maps_url) }
        : null,
  };
}

/**
 * Everything /p/[id] renders, for the viewer's session:
 *  - signed in: the plan row (RLS has applied the audience rules; a plan that doesn't match comes back
 *    null and is indistinguishable from a missing one);
 *  - logged out, or signed in without a gender yet: the public function, which shows gendered plans
 *    only as "restricted" and never returns the meeting point or description.
 */
export async function loadPlanPage(
  client: MaholClient,
  userId: string | null,
  planId: string,
  locale: Locale,
): Promise<PlanPageData> {
  if (userId) {
    const detail = await getPlanDetail(client, planId, { viewerId: userId });
    if (detail) {
      const [category, city] = await Promise.all([
        refName(client, "categories", detail.plan.category_id, locale),
        refName(client, "cities", detail.plan.city_id, locale),
      ]);
      return fromDetail(detail, {
        category: category.name,
        categorySlug: category.slug,
        city: city.name,
      });
    }
  }

  // Logged-out viewers use the cookie-less client so this read is shared with the page metadata.
  const pub = userId ? await getPublicPlan(client, planId) : await getAnonPublicPlan(planId);
  if (!pub) return { kind: "unavailable" };
  if (pub.restricted) {
    return { kind: "restricted", audience: pub.audience, signedIn: userId !== null };
  }
  return {
    kind: "plan",
    view: fromPublicPlan(pub, locale),
    viewer: { signedIn: userId !== null, isHost: false, membership: null },
    people: [],
    goingTotal: 0,
    meeting: null,
  };
}

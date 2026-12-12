import { loadCategories, type RefItem } from "@/app/(shell)/discover/_lib/data";
import {
  bucketMyPlans,
  type MembershipStatus,
  type MyPlanBuckets,
  type MyPlanEntry,
  type PlanLifecycleStatus,
} from "@mahol/core";
import {
  getPublicProfiles,
  toMaholDbError,
  type MaholClient,
  type PlanAudience,
  type PublicProfile,
} from "@mahol/db";
import type { Locale } from "@mahol/i18n";

/** The columns of a plan a "My plans" card needs. */
const COLUMNS =
  "id, host_id, category_id, title, starts_at, ends_at, status, audience, area_name, capacity, spots_taken, waitlist_count, cost_per_person_pkr, cover_path, cover_preset, cover_color" as const;

export interface MyPlan {
  id: string;
  hostId: string;
  categoryId: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  status: PlanLifecycleStatus;
  audience: PlanAudience;
  areaName: string | null;
  capacity: number;
  spotsTaken: number;
  waitlistCount: number;
  costPerPersonPkr: number;
  coverPath: string | null;
  coverPreset: string | null;
  coverColor: string | null;
}

interface PlanRow {
  id: string;
  host_id: string;
  category_id: string;
  title: string;
  starts_at: string;
  ends_at: string | null;
  status: PlanLifecycleStatus;
  audience: PlanAudience;
  area_name: string | null;
  capacity: number;
  spots_taken: number;
  waitlist_count: number;
  cost_per_person_pkr: number;
  cover_path?: string | null;
  cover_preset?: string | null;
  cover_color?: string | null;
}

export function toMyPlan(row: PlanRow): MyPlan {
  return {
    id: row.id,
    hostId: row.host_id,
    categoryId: row.category_id,
    title: row.title,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    status: row.status,
    audience: row.audience,
    areaName: row.area_name,
    capacity: row.capacity,
    spotsTaken: row.spots_taken,
    waitlistCount: row.waitlist_count,
    costPerPersonPkr: row.cost_per_person_pkr,
    coverPath: row.cover_path ?? null,
    coverPreset: row.cover_preset ?? null,
    coverColor: row.cover_color ?? null,
  };
}

export interface MyPlansData {
  buckets: MyPlanBuckets<MyPlan>;
  /** Requests waiting for the host's answer, by plan id. */
  pending: Map<string, number>;
  /** Hosts of the plans the person has joined (hidden hosts are absent). */
  hosts: Map<string, PublicProfile>;
  categories: RefItem[];
}

/** Plans per list: more than a person can scroll through on a phone, and a bound on the query. */
const LIMIT = 100;

/**
 * Everything S8 shows: the plans the person hosts and the plans they joined, sorted into the three
 * tabs. RLS keeps it honest: a host sees their own drafts and all their members, a member sees only
 * plans their gender may see.
 */
export async function loadMyPlans(
  client: MaholClient,
  userId: string,
  locale: Locale,
  now: Date = new Date(),
): Promise<MyPlansData> {
  const [hostedRes, joinedRes, categories] = await Promise.all([
    client
      .from("plans")
      .select(COLUMNS)
      .eq("host_id", userId)
      .order("starts_at", { ascending: false })
      .limit(LIMIT),
    client
      .from("plan_members")
      .select(`status, plan:plans!inner(${COLUMNS})`)
      .eq("user_id", userId)
      .eq("role", "member")
      .in("status", ["requested", "approved", "waitlisted"])
      .limit(LIMIT),
    loadCategories(client, locale),
  ]);
  if (hostedRes.error) throw toMaholDbError(hostedRes.error);
  if (joinedRes.error) throw toMaholDbError(joinedRes.error);

  const entries: MyPlanEntry<MyPlan>[] = [
    ...(hostedRes.data ?? []).map((row) => ({
      plan: toMyPlan(row),
      role: "host" as const,
      membership: "approved" as MembershipStatus,
    })),
    ...(joinedRes.data ?? []).map((row) => ({
      plan: toMyPlan(row.plan),
      role: "member" as const,
      membership: row.status as MembershipStatus,
    })),
  ];
  const buckets = bucketMyPlans(entries, now);

  const liveHosted = buckets.hosting.filter((e) => e.plan.status !== "draft").map((e) => e.plan.id);
  const [pendingRes, hosts] = await Promise.all([
    liveHosted.length === 0
      ? Promise.resolve({ data: [] as { plan_id: string }[], error: null })
      : client
          .from("plan_members")
          .select("plan_id")
          .eq("status", "requested")
          .in("plan_id", liveHosted),
    getPublicProfiles(
      client,
      buckets.going.map((e) => e.plan.hostId),
    ),
  ]);
  if (pendingRes.error) throw toMaholDbError(pendingRes.error);

  const pending = new Map<string, number>();
  for (const row of pendingRes.data ?? []) {
    pending.set(row.plan_id, (pending.get(row.plan_id) ?? 0) + 1);
  }
  return { buckets, pending, hosts, categories };
}

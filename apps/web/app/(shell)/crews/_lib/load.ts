import { displayName } from "@/app/p/[id]/_lib/display";
import {
  getPublicProfiles,
  toMaholDbError,
  type MaholClient,
  type PlanAudience,
  type PlanStatus,
} from "@mahol/db";

export interface CrewSummary {
  id: string;
  name: string;
  categoryId: string;
  memberCount: number;
}

/** The crews the person is in (RLS: only crews they belong to), newest first, with member counts. */
export async function loadMyCrews(client: MaholClient, userId: string): Promise<CrewSummary[]> {
  const { data, error } = await client
    .from("crew_members")
    .select("created_at, crew:crews!inner(id, name, category_id)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw toMaholDbError(error);
  const rows = data ?? [];
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.crew.id);
  const { data: members, error: membersError } = await client
    .from("crew_members")
    .select("crew_id")
    .in("crew_id", ids);
  if (membersError) throw toMaholDbError(membersError);
  const counts = new Map<string, number>();
  for (const m of members ?? []) counts.set(m.crew_id, (counts.get(m.crew_id) ?? 0) + 1);

  return rows.map((r) => ({
    id: r.crew.id,
    name: r.crew.name,
    categoryId: r.crew.category_id,
    memberCount: counts.get(r.crew.id) ?? 1,
  }));
}

export interface CrewMember {
  userId: string;
  /** "Maryam K.", or null when the profile is hidden from the viewer. */
  name: string | null;
  isOwner: boolean;
  isSelf: boolean;
}

export interface CrewPlan {
  id: string;
  title: string;
  startsAt: string;
  status: PlanStatus;
  audience: PlanAudience;
  areaName: string | null;
  capacity: number;
  spotsTaken: number;
  costPerPersonPkr: number;
  categoryId: string;
  coverPath: string | null;
  coverPreset: string | null;
  coverColor: string | null;
}

export interface CrewDetail {
  id: string;
  name: string;
  categoryId: string;
  cityId: string;
  /** Title of the plan the crew started from, when the viewer can still read it. */
  startedFrom: string | null;
  members: CrewMember[];
  upcoming: CrewPlan[];
}

/** One crew for a member: null when it doesn't exist or the viewer isn't in it (the same page for both). */
export async function loadCrew(
  client: MaholClient,
  viewerId: string,
  crewId: string,
  now: Date = new Date(),
): Promise<CrewDetail | null> {
  const { data: crew, error } = await client
    .from("crews")
    .select("id, name, category_id, city_id, created_from_plan_id, owner_id")
    .eq("id", crewId)
    .maybeSingle();
  if (error) throw toMaholDbError(error);
  if (!crew) return null;

  const [membersRes, plansRes, sourceRes] = await Promise.all([
    client
      .from("crew_members")
      .select("user_id, role, created_at")
      .eq("crew_id", crewId)
      .order("created_at", { ascending: true }),
    client
      .from("plans")
      .select(
        "id, title, starts_at, status, audience, area_name, capacity, spots_taken, cost_per_person_pkr, category_id, cover_path, cover_preset, cover_color",
      )
      .eq("crew_id", crewId)
      .in("status", ["published", "full"])
      .gt("starts_at", now.toISOString())
      .order("starts_at", { ascending: true })
      .limit(10),
    crew.created_from_plan_id
      ? client.from("plans").select("title").eq("id", crew.created_from_plan_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  for (const res of [membersRes, plansRes, sourceRes]) {
    if (res.error) throw toMaholDbError(res.error);
  }

  const memberRows = membersRes.data ?? [];
  const profiles = await getPublicProfiles(
    client,
    memberRows.map((m) => m.user_id),
  );

  return {
    id: crew.id,
    name: crew.name,
    categoryId: crew.category_id,
    cityId: crew.city_id,
    startedFrom: sourceRes.data?.title ?? null,
    members: memberRows.map((m) => ({
      userId: m.user_id,
      name: displayName(profiles.get(m.user_id)),
      isOwner: m.user_id === crew.owner_id,
      isSelf: m.user_id === viewerId,
    })),
    upcoming: (plansRes.data ?? []).map((p) => ({
      id: p.id,
      title: p.title,
      startsAt: p.starts_at,
      status: p.status,
      audience: p.audience,
      areaName: p.area_name,
      capacity: p.capacity,
      spotsTaken: p.spots_taken,
      costPerPersonPkr: p.cost_per_person_pkr,
      categoryId: p.category_id,
      coverPath: p.cover_path,
      coverPreset: p.cover_preset,
      coverColor: p.cover_color,
    })),
  };
}

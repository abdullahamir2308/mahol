/**
 * Shared helpers for the W2.4 specs (day-of and after the plan). Setup that a person could not do by
 * hand, such as a plan that started an hour ago, goes through the local admin client (the service
 * role is not an API role, so the "starts in the future" guards do not apply to it). Everything the
 * specs actually test is driven through the real UI.
 */
import {
  createFreshUser,
  deleteFreshUser,
  findUserIdByPhone,
  TEST_USERS,
  type FreshUser,
  type TestUserIndex,
} from "../fixtures/auth";
import { adminClient } from "../fixtures/supabase";

export const unique = (prefix: string) =>
  `${prefix} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const hoursFromNow = (hours: number): string =>
  new Date(Date.now() + hours * 3_600_000).toISOString();

export interface Person extends FreshUser {
  firstName: string;
  lastInitial: string;
}

/** A brand-new account with a finished profile (onboarding answers written directly). */
export async function createPerson(
  firstName: string,
  gender: "female" | "male" = "female",
): Promise<Person> {
  const user = await createFreshUser();
  const admin = adminClient();
  const { data: city, error: cityError } = await admin
    .from("cities")
    .select("id")
    .eq("slug", "islamabad")
    .single();
  if (cityError) throw cityError;
  const lastInitial = "T";
  const { error } = await admin
    .from("profiles")
    .update({
      first_name: firstName,
      last_initial: lastInitial,
      gender,
      is_18_confirmed: true,
      city_id: city.id,
    })
    .eq("id", user.id);
  if (error) throw error;
  return { ...user, firstName, lastInitial };
}

/** Auth user id of a seeded test user (1 male, 2 female, 3 admin, 4 female host, 5 male host). */
export async function seededUserId(index: TestUserIndex): Promise<string> {
  const id = await findUserIdByPhone(TEST_USERS[index].phone);
  if (!id) throw new Error(`No seeded user ${index}; run supabase db reset`);
  return id;
}

export interface SeededPlan {
  id: string;
  title: string;
}

interface SeedPlanOptions {
  hostId: string;
  title: string;
  /** Hours from now the plan starts (negative: already started). */
  startsInHours: number;
  endsInHours?: number | null;
  status?: "published" | "full" | "cancelled";
  audience?: "family" | "men_only" | "women_only";
  capacity?: number;
  /** Approved members with their attendance mark, if any. */
  members?: Array<{ userId: string; attended?: boolean | null; confirmed?: boolean }>;
}

/** Inserts a plan (the trigger adds the host's own approved row) and its approved members. */
export async function seedPlan(options: SeedPlanOptions): Promise<SeededPlan> {
  const admin = adminClient();
  const { data: city } = await admin.from("cities").select("id").eq("slug", "islamabad").single();
  const { data: category } = await admin
    .from("categories")
    .select("id")
    .eq("is_live", true)
    .order("sort")
    .limit(1)
    .single();
  if (!city || !category) throw new Error("seed has no live city or category");

  const { data: plan, error } = await admin
    .from("plans")
    .insert({
      host_id: options.hostId,
      city_id: city.id,
      category_id: category.id,
      title: options.title,
      starts_at: hoursFromNow(options.startsInHours),
      ends_at:
        options.endsInHours === null || options.endsInHours === undefined
          ? null
          : hoursFromNow(options.endsInHours),
      area_name: "E2E Park",
      capacity: options.capacity ?? 8,
      audience: options.audience ?? "family",
      join_mode: "approval",
      status: options.status ?? "published",
    })
    .select("id")
    .single();
  if (error) throw error;

  for (const member of options.members ?? []) {
    const { error: memberError } = await admin.from("plan_members").insert({
      plan_id: plan.id,
      user_id: member.userId,
      role: "member",
      status: "approved",
      decided_at: new Date().toISOString(),
      confirmed_at: member.confirmed ? new Date().toISOString() : null,
    });
    if (memberError) throw memberError;
    // Set after the insert so the reliability trigger (which watches updates) runs.
    if (member.attended !== undefined && member.attended !== null) {
      const { error: markError } = await admin
        .from("plan_members")
        .update({ attended: member.attended })
        .eq("plan_id", plan.id)
        .eq("user_id", member.userId);
      if (markError) throw markError;
    }
  }
  return { id: plan.id, title: options.title };
}

/** Removes what a spec created: plans (members, ratings cascade), crews made from them, follows and notifications. */
export async function cleanup(options: {
  planIds?: string[];
  people?: Array<FreshUser | undefined>;
  crewIds?: string[];
}): Promise<void> {
  const admin = adminClient();
  const crewIds = [...(options.crewIds ?? [])];
  if (options.planIds?.length) {
    const { data } = await admin
      .from("crews")
      .select("id")
      .in("created_from_plan_id", options.planIds);
    for (const crew of data ?? []) crewIds.push(crew.id);
    const { data: crewPlans } = await admin.from("plans").select("id").in("crew_id", crewIds);
    for (const p of crewPlans ?? []) options.planIds.push(p.id);
  }
  if (crewIds.length) await admin.from("crews").delete().in("id", crewIds);
  if (options.planIds?.length) await admin.from("plans").delete().in("id", options.planIds);
  // Emptied, not just read: a worker can run a second part of the same file (fullyParallel), with these lists still
  // in memory, and its afterAll must not remove the same accounts again.
  options.planIds?.splice(0);
  options.crewIds?.splice(0);
  for (const person of options.people?.splice(0) ?? []) {
    if (!person) continue;
    await admin
      .from("follows")
      .delete()
      .or(`follower_id.eq.${person.id},followee_id.eq.${person.id}`);
    await deleteFreshUser(person);
  }
}

/** A notification for someone, written the way the database's own triggers write them. */
export async function seedNotification(input: {
  userId: string;
  type: string;
  payload: Record<string, unknown>;
  readAt?: string | null;
  createdAt?: string;
}): Promise<string> {
  const admin = adminClient();
  const { data, error } = await admin
    .from("notifications")
    .insert({
      user_id: input.userId,
      type: input.type,
      payload: input.payload,
      read_at: input.readAt ?? null,
      ...(input.createdAt ? { created_at: input.createdAt } : {}),
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

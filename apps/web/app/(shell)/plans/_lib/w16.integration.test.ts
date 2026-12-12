import type { PlanData } from "@mahol/core";
import {
  cancelMembership,
  decideRequest,
  getPublicProfiles,
  joinPlan,
  MaholDbError,
  promoteWaitlist,
} from "@mahol/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  anonymousClient,
  categoryIds,
  createTestCity,
  daysFromNow,
  INTEGRATION,
  removePlansAndCity,
  signInUser,
  unique,
  type TestUser,
} from "@/app/p/[id]/_lib/integration-support";
import { planFailureFromDb } from "../../create/_lib/errors";
import { persistPlan, type ExistingPlanRow } from "../../create/_lib/save";
import { loadMyPlans } from "./load";

/**
 * Create, requests, My plans and profile data paths against the real database (RLS, guard triggers, RPCs).
 * Needs the local stack: `pnpm db:start`, then run with E2E_SUPABASE=1. Skipped otherwise.
 */
describe.skipIf(!INTEGRATION)("W1.6 data paths (local Supabase)", () => {
  let admin: TestUser;
  let maleHost: TestUser;
  let femaleHost: TestUser;
  let male: TestUser;
  let female: TestUser;
  let city: { id: string; slug: string };
  let sports: string;
  let circles: string;
  const planIds: string[] = [];

  const data = (over: Partial<PlanData> = {}): PlanData => ({
    categoryId: sports,
    cityId: city.id,
    title: unique("IT W16"),
    description: "IT description",
    skillLevel: "any",
    startsAt: daysFromNow(4).toISOString(),
    isMultiDay: false,
    endsAt: null,
    areaName: "IT Area",
    meetingPoint: "IT private gate",
    mapsUrl: "https://maps.example.com/it",
    capacity: 3,
    costPerPersonPkr: 250,
    costNote: null,
    joinMode: "approval",
    audience: "family",
    ...over,
  });

  async function save(
    host: TestUser,
    over: Partial<PlanData> = {},
    intent: "draft" | "publish" = "publish",
  ) {
    const saved = await persistPlan(host.client, {
      hostId: host.id,
      existing: null,
      data: data(over),
      intent,
    });
    planIds.push(saved.planId);
    return saved;
  }

  beforeAll(async () => {
    [admin, maleHost, femaleHost, male, female] = await Promise.all([
      signInUser("admin"),
      signInUser("maleHost"),
      signInUser("femaleHost"),
      signInUser("male"),
      signInUser("female"),
    ]);
    city = await createTestCity(admin);
    const categories = await categoryIds(admin.client);
    sports = categories.find((c) => c.slug === "sports")!.id;
    circles = categories.find((c) => c.slug === "womens-circles")!.id;
  });

  afterAll(async () => {
    if (admin) await removePlansAndCity(admin, planIds, city?.id);
  });

  it("saves a draft with its private meeting point, then publishes the same plan", async () => {
    const draft = await save(maleHost, {}, "draft");
    expect(draft).toMatchObject({ status: "draft", created: true, publishedNow: false });

    const { data: row } = await maleHost.client
      .from("plans")
      .select("id, host_id, status, audience, starts_at, spots_taken")
      .eq("id", draft.planId)
      .single();
    expect(row).toMatchObject({ host_id: maleHost.id, status: "draft", audience: "family" });
    const { data: priv } = await maleHost.client
      .from("plan_private")
      .select("meeting_point_text, maps_url")
      .eq("plan_id", draft.planId)
      .single();
    expect(priv).toEqual({
      meeting_point_text: "IT private gate",
      maps_url: "https://maps.example.com/it",
    });

    // Nobody else can see a draft, not even a signed-in member.
    const other = await male.client.from("plans").select("id").eq("id", draft.planId);
    expect(other.data).toEqual([]);

    const published = await persistPlan(maleHost.client, {
      hostId: maleHost.id,
      existing: row as ExistingPlanRow,
      data: data({ title: "IT W16 renamed", audience: "men_only" }),
      intent: "publish",
    });
    expect(published).toMatchObject({ planId: draft.planId, status: "published", created: false });

    // Once live: other people see it (audience was changed while it was still a draft).
    const seen = await male.client
      .from("plans")
      .select("id, audience")
      .eq("id", draft.planId)
      .single();
    expect(seen.data).toEqual({ id: draft.planId, audience: "men_only" });
  });

  it("changes to a live plan leave the audience alone, and the database refuses a direct change", async () => {
    const live = await save(maleHost);
    const existing: ExistingPlanRow = {
      id: live.planId,
      host_id: maleHost.id,
      status: "published",
      audience: "family",
      starts_at: data().startsAt,
      spots_taken: 0,
    };
    // The form sends a different audience; persistPlan drops it for a live plan.
    await persistPlan(maleHost.client, {
      hostId: maleHost.id,
      existing,
      data: data({ title: "IT W16 edited", audience: "men_only", capacity: 5 }),
      intent: "draft",
    });
    const { data: after } = await maleHost.client
      .from("plans")
      .select("audience, capacity, title")
      .eq("id", live.planId)
      .single();
    expect(after).toEqual({ audience: "family", capacity: 5, title: "IT W16 edited" });

    const direct = await maleHost.client
      .from("plans")
      .update({ audience: "men_only" })
      .eq("id", live.planId);
    expect(direct.error?.message).toContain("audience_locked");
    expect(
      planFailureFromDb(new MaholDbError("audience_locked", "audience_locked", null, null)),
    ).toEqual({
      status: "invalid",
      errors: { audience: "audience_locked" },
    });
  });

  it("refuses wrong-gender audiences, Women's circles for everyone else, and past start times", async () => {
    const failures = await Promise.all([
      save(maleHost, { audience: "women_only" }).catch((e: unknown) => e),
      save(femaleHost, { audience: "men_only" }).catch((e: unknown) => e),
      save(femaleHost, { categoryId: circles, audience: "family" }).catch((e: unknown) => e),
      save(maleHost, { startsAt: daysFromNow(-1).toISOString() }).catch((e: unknown) => e),
    ]);
    for (const failure of failures) expect(failure).toBeInstanceOf(MaholDbError);

    // The first two are row-level-security refusals the form turns into "not allowed".
    expect(planFailureFromDb(failures[0])).toEqual({ status: "error", code: "not_allowed" });
    expect(planFailureFromDb(failures[1])).toEqual({ status: "error", code: "not_allowed" });
    expect(planFailureFromDb(failures[2])).toEqual({
      status: "invalid",
      errors: { audience: "audience_must_be_women_only" },
    });
    expect(planFailureFromDb(failures[3])).toEqual({
      status: "invalid",
      errors: { startsAt: "starts_in_past" },
    });

    // A woman can host a women-only Women's circles plan.
    const circle = await save(femaleHost, { categoryId: circles, audience: "women_only" });
    expect(circle.status).toBe("published");
  });

  it("My plans: the host's draft stays private, members find the plan under Going", async () => {
    const draft = await save(maleHost, { title: unique("IT draft") }, "draft");
    const plan = await save(maleHost, {
      title: unique("IT live"),
      capacity: 2,
      joinMode: "approval",
    });

    await joinPlan(male.client, plan.planId);
    await joinPlan(female.client, plan.planId);

    const hosted = await loadMyPlans(maleHost.client, maleHost.id, "en");
    const hostingIds = hosted.buckets.hosting.map((e) => e.plan.id);
    expect(hostingIds).toContain(draft.planId);
    expect(hostingIds).toContain(plan.planId);
    expect(hosted.pending.get(plan.planId)).toBe(2);
    expect(hosted.pending.has(draft.planId)).toBe(false);

    const mine = await loadMyPlans(male.client, male.id, "en");
    const going = mine.buckets.going.map((e) => e.plan.id);
    expect(going).toContain(plan.planId);
    expect(going).not.toContain(draft.planId);
    expect(mine.hosts.get(maleHost.id)?.first_name).toBeTruthy();
    expect(mine.categories.some((c) => c.slug === "sports")).toBe(true);
  });

  it("approve, decline, promote and leave behave as the host and members see them", async () => {
    const plan = await save(maleHost, { capacity: 1, joinMode: "approval" });
    const first = await joinPlan(male.client, plan.planId);
    const second = await joinPlan(female.client, plan.planId);
    expect(first.status).toBe("requested");
    expect(second.status).toBe("waitlisted");

    // Only the host can answer (anyone else is told the request is not there); and an answer is final.
    const notHost = await decideRequest(female.client, first.id, true).catch((e: unknown) => e);
    expect(notHost).toMatchObject({ code: "member_not_found" });

    // Declining the one pending request moves the waitlist up (approval plans: to "requested").
    const declined = await decideRequest(maleHost.client, first.id, false);
    expect(declined.status).toBe("declined");
    const again = await decideRequest(maleHost.client, first.id, true).catch((e: unknown) => e);
    expect(again).toMatchObject({ code: "invalid_state" });

    const afterDecline = await loadMyPlans(female.client, female.id, "en");
    expect(afterDecline.buckets.going.find((e) => e.plan.id === plan.planId)?.membership).toBe(
      "requested",
    );

    const approved = await decideRequest(maleHost.client, second.id, true);
    expect(approved.status).toBe("approved");

    // Raise the capacity, add a person to the waitlist, then move them up.
    // A declined person cannot ask again, so a third member takes the waitlist place.
    const waiting = await joinPlan(admin.client, plan.planId);
    expect(waiting.status).toBe("waitlisted");
    const raised = await maleHost.client
      .from("plans")
      .update({ capacity: 2 })
      .eq("id", plan.planId);
    expect(raised.error).toBeNull();
    expect(await promoteWaitlist(maleHost.client, plan.planId)).toBe(1);

    // A member leaves; the host is told "host_cannot_leave" if they try.
    await cancelMembership(female.client, plan.planId, "IT: cannot make it");
    const hostLeaves = await cancelMembership(maleHost.client, plan.planId).catch(
      (e: unknown) => e,
    );
    expect(hostLeaves).toMatchObject({ code: "host_cannot_leave" });
  });

  it("public profiles follow each person's privacy and need a relationship", async () => {
    // A hide_from_men member of a plan the woman hosts (the seed puts one on her family plan).
    const { data: hidden } = await admin.client
      .from("profiles")
      .select("id")
      .eq("hide_from_men", true);
    const { data: hosted } = await admin.client.from("plans").select("id").eq("host_id", female.id);
    const { data: rows } = await admin.client
      .from("plan_members")
      .select("user_id")
      .in(
        "plan_id",
        (hosted ?? []).map((p) => p.id),
      )
      .in(
        "user_id",
        (hidden ?? []).map((p) => p.id),
      )
      .limit(1);
    const hiddenId = rows?.[0]?.user_id;
    expect(hiddenId).toBeTruthy();
    // Her own plan's member: she sees the profile; a man gets nothing (hide_from_men).
    const forWoman = await getPublicProfiles(female.client, [hiddenId!]);
    expect(forWoman.get(hiddenId!)?.first_name).toBeTruthy();
    expect((await getPublicProfiles(male.client, [hiddenId!])).has(hiddenId!)).toBe(false);

    // Self is always related.
    expect((await getPublicProfiles(male.client, [male.id])).get(male.id)?.first_name).toBeTruthy();
    // The view itself is closed to clients (no scraping).
    const viewRead = await male.client.from("public_profiles").select("id").limit(1);
    expect(viewRead.error?.code).toBe("42501");
    // Nothing for a logged-out visitor, which is why /u/<id> is for signed-in members only.
    await expect(getPublicProfiles(anonymousClient(), [male.id])).rejects.toBeInstanceOf(
      MaholDbError,
    );
  });

  it("a person edits their own bio, and cannot change gender or system columns", async () => {
    const before = await female.client
      .from("profiles")
      .select("bio, gender")
      .eq("id", female.id)
      .single();
    const bio = unique("IT bio");
    const edited = await female.client
      .from("profiles")
      .update({ bio })
      .eq("id", female.id)
      .select("bio")
      .single();
    expect(edited.data?.bio).toBe(bio);

    const gender = await female.client
      .from("profiles")
      .update({ gender: "male" })
      .eq("id", female.id);
    expect(gender.error?.message).toContain("gender_locked");
    const system = await female.client
      .from("profiles")
      .update({ is_verified_host: true })
      .eq("id", female.id);
    expect(system.error?.message).toContain("protected_column");

    // Put the seed account back as it was.
    await female.client
      .from("profiles")
      .update({ bio: before.data?.bio ?? null })
      .eq("id", female.id);
  });
});

import {
  anonymousClient,
  categoryIds,
  createTestCity,
  daysFromNow,
  INTEGRATION,
  insertPlan,
  removePlansAndCity,
  signInUser,
  type TestUser,
} from "@/app/p/[id]/_lib/integration-support";
import { loadFollowState } from "@/app/u/_lib/follow-state";
import { loadCrewForCreate } from "@/app/(shell)/create/_lib/crew";
import { countUnread, loadNotificationsPage } from "@/app/(shell)/notifications/_lib/load";
import { confirmPlan, createCrewFromPlan, joinPlan, markAttendance, MaholDbError } from "@mahol/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { afterErrorCode, afterErrorKey } from "./_lib/errors";

/**
 * W2.4 data paths against the real database: the rules the screens rely on, with RLS and the
 * guards in place. A plan that has already started cannot be created through the API, so what
 * happens after a plan (attendance, ratings, crews) is covered end to end in the Playwright specs
 * (e2e/specs/after.spec.ts); this file checks the refusals before the start and everything that
 * works on a future plan. Needs the local stack and E2E_SUPABASE=1; skipped otherwise.
 */
describe.skipIf(!INTEGRATION)("W2.4 data paths (local Supabase)", () => {
  let admin: TestUser;
  let host: TestUser;
  let member: TestUser;
  let stranger: TestUser;
  let city: { id: string };
  let planId: string;
  const planIds: string[] = [];

  beforeAll(async () => {
    [admin, host, member, stranger] = await Promise.all([
      signInUser("admin"),
      signInUser("maleHost"),
      signInUser("male"),
      signInUser("female"),
    ]);
    city = await createTestCity(admin);
    const [category] = await categoryIds(admin.client);
    planId = await insertPlan(host, {
      cityId: city.id,
      categoryId: category!.id,
      title: "IT W24 future plan",
      startsAt: daysFromNow(3),
      joinMode: "open",
    });
    planIds.push(planId);
    await joinPlan(member.client, planId);
  });

  afterAll(async () => {
    await removePlansAndCity(admin, planIds, city?.id);
  });

  it("follows: only people you share a plan or crew with", async () => {
    // A stranger shares nothing with the host: the button is not offered and the policy refuses.
    expect(await loadFollowState(stranger.client, stranger.id, host.id)).toEqual({
      following: false,
      canFollow: false,
    });
    const refused = await stranger.client
      .from("follows")
      .insert({ follower_id: stranger.id, followee_id: host.id });
    expect(refused.error?.code).toBe("42501");

    // A joined member shares the plan.
    expect(await loadFollowState(member.client, member.id, host.id)).toEqual({
      following: false,
      canFollow: true,
    });
    const inserted = await member.client
      .from("follows")
      .insert({ follower_id: member.id, followee_id: host.id });
    expect(inserted.error).toBeNull();
    // A second follow is a duplicate the action treats as done.
    const again = await member.client
      .from("follows")
      .insert({ follower_id: member.id, followee_id: host.id });
    expect(again.error?.code).toBe("23505");
    expect(await loadFollowState(member.client, member.id, host.id)).toEqual({
      following: true,
      canFollow: true,
    });

    // Nobody can follow as someone else.
    const forged = await member.client
      .from("follows")
      .insert({ follower_id: stranger.id, followee_id: host.id });
    expect(forged.error?.code).toBe("42501");

    const removed = await member.client
      .from("follows")
      .delete()
      .eq("follower_id", member.id)
      .eq("followee_id", host.id);
    expect(removed.error).toBeNull();
    expect((await loadFollowState(member.client, member.id, host.id)).following).toBe(false);
  });

  it("notifications: your own list, your own read marks, nothing else writable", async () => {
    // Joining told the host a request came in or the member that they're in; read what the member got.
    const page = await loadNotificationsPage(member.client, member.id, null, 20);
    expect(page.rows.length).toBeGreaterThan(0);
    const unread = await countUnread(member.client, member.id);
    expect(unread).toBeGreaterThan(0);

    const target = page.rows.find((row) => row.read_at === null)!;
    const marked = await member.client
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("user_id", member.id)
      .in("id", [target.id])
      .is("read_at", null)
      .select("id");
    expect(marked.data).toHaveLength(1);
    expect(await countUnread(member.client, member.id)).toBe(unread - 1);

    // Another person's notification is invisible and unchangeable.
    const hostRows = await loadNotificationsPage(host.client, host.id, null, 5);
    expect(hostRows.rows.length).toBeGreaterThan(0);
    const foreign = await member.client
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("id", hostRows.rows[0]!.id)
      .select("id");
    expect(foreign.data ?? []).toHaveLength(0);

    // Only read_at may change.
    const tampered = await member.client
      .from("notifications")
      .update({ payload: { plan_title: "forged" } })
      .eq("id", target.id);
    expect(tampered.error).not.toBeNull();

    // A logged-out visitor reads nothing.
    expect(await countUnread(anonymousClient(), null)).toBe(0);
  });

  it("settings: the four switches are stored on your own profile and nothing else is accepted", async () => {
    const good = { chat: false, reminders: true, requests: true, social: false };
    const saved = await member.client
      .from("profiles")
      .update({ notification_prefs: good })
      .eq("id", member.id)
      .select("notification_prefs")
      .single();
    expect(saved.data?.notification_prefs).toEqual(good);

    for (const bad of [
      { chat: "no", reminders: true, requests: true, social: true },
      { chat: true, reminders: true, requests: true, social: true, marketing: true },
    ]) {
      const refused = await member.client
        .from("profiles")
        .update({ notification_prefs: bad })
        .eq("id", member.id);
      expect(refused.error).not.toBeNull();
    }

    // Someone else's profile is not writable.
    const other = await member.client
      .from("profiles")
      .update({ notification_prefs: good })
      .eq("id", host.id)
      .select("id");
    expect(other.data ?? []).toHaveLength(0);

    await member.client
      .from("profiles")
      .update({ notification_prefs: { chat: true, reminders: true, requests: true, social: true } })
      .eq("id", member.id);
  });

  it("confirm: members confirm a plan that has not started; others are refused", async () => {
    await expect(confirmPlan(stranger.client, planId)).rejects.toMatchObject({
      code: "membership_not_found",
    });
    const row = await confirmPlan(member.client, planId);
    expect(row.confirmed_at).not.toBeNull();
    // Confirming twice keeps the first time.
    const again = await confirmPlan(member.client, planId);
    expect(again.confirmed_at).toBe(row.confirmed_at);
  });

  it("before the start nothing after the plan is possible, and each refusal has its own message", async () => {
    const attendance = await markAttendance(host.client, planId, [member.id], true).catch(
      (error: unknown) => error,
    );
    expect(attendance).toBeInstanceOf(MaholDbError);
    expect(afterErrorKey(afterErrorCode(attendance))).not.toBe("generic");

    // Only the host marks attendance.
    const notHost = await markAttendance(member.client, planId, [member.id], true).catch(
      (error: unknown) => error,
    );
    expect(notHost).toBeInstanceOf(MaholDbError);

    const crew = await createCrewFromPlan(member.client, planId).catch((error: unknown) => error);
    expect(crew).toBeInstanceOf(MaholDbError);
    expect(afterErrorKey(afterErrorCode(crew))).not.toBe("generic");

    // A rating is refused by the policy until the plan is over: reported as "not allowed".
    const rating = await member.client
      .from("ratings")
      .insert({ plan_id: planId, rater_id: member.id, score: 5, comment: null });
    expect(rating.error).not.toBeNull();
  });

  it("crews: a crew the person is not in never opens the create form", async () => {
    expect(
      await loadCrewForCreate(member.client, "88888888-8888-4888-8888-888888888888"),
    ).toBeNull();
    expect(await loadCrewForCreate(member.client, "not-an-id")).toBeNull();
  });

  it("a plan can't be created for a crew the host is not in", async () => {
    const [category] = await categoryIds(admin.client);
    const forged = await host.client.from("plans").insert({
      host_id: host.id,
      city_id: city.id,
      category_id: category!.id,
      title: "IT W24 forged crew",
      starts_at: daysFromNow(5).toISOString(),
      area_name: "IT",
      capacity: 4,
      audience: "family",
      status: "draft",
      crew_id: "88888888-8888-4888-8888-888888888888",
    });
    expect(forged.error).not.toBeNull();
  });
});

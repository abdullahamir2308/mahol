import type { PlanData } from "@mahol/core";
import { MaholDbError } from "@mahol/db";
import { describe, expect, it } from "vitest";
import { fakeSupabase, type RecordedCall } from "../../plans/_lib/fake-supabase";
import { persistPlan, toPlanRow, type ExistingPlanRow } from "./save";

const HOST = "00000000-0000-4000-8000-000000000005";
const PLAN = "99999999-9999-4999-8999-999999999999";

const data: PlanData = {
  categoryId: "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e",
  cityId: "11111111-1111-4111-8111-111111111111",
  title: "Sunday cricket",
  description: null,
  skillLevel: "any",
  startsAt: "2026-12-20T13:00:00.000Z",
  isMultiDay: false,
  endsAt: null,
  areaName: "F-9",
  meetingPoint: "Gate 2",
  mapsUrl: "https://maps.example.com/?q=1",
  capacity: 8,
  costPerPersonPkr: 500,
  costNote: null,
  joinMode: "approval",
  audience: "family",
};

const existing = (over: Partial<ExistingPlanRow> = {}): ExistingPlanRow => ({
  id: PLAN,
  host_id: HOST,
  status: "draft",
  audience: "family",
  starts_at: data.startsAt,
  spots_taken: 0,
  ...over,
});

/** A database that accepts everything and says the plan is `status` after the final update. */
function happyDb(finalStatus = "published") {
  return fakeSupabase((call: RecordedCall) => {
    if (call.table === "plans" && call.op === "insert") return { data: { id: PLAN } };
    if (call.table === "plans" && call.op === "update") {
      return { data: { id: PLAN, status: finalStatus } };
    }
    return {};
  });
}

describe("toPlanRow", () => {
  it("writes only the columns the host owns (never host, status or counts)", () => {
    expect(Object.keys(toPlanRow(data)).sort()).toEqual(
      [
        "area_name",
        "audience",
        "capacity",
        "category_id",
        "city_id",
        "cost_note",
        "cost_per_person_pkr",
        "description",
        "ends_at",
        "is_multi_day",
        "join_mode",
        "skill_level",
        "starts_at",
        "title",
      ].sort(),
    );
  });
});

describe("persistPlan: a new plan", () => {
  it("saves a draft: the plan, then its meeting point, and nothing is published", async () => {
    const { client, calls } = happyDb();
    const result = await persistPlan(client, {
      hostId: HOST,
      existing: null,
      data,
      intent: "draft",
    });

    expect(result).toEqual({
      planId: PLAN,
      status: "draft",
      created: true,
      publishedNow: false,
      hostCheckRequired: false,
    });
    expect(calls.map((c) => `${c.table}:${c.op}`)).toEqual(["plans:insert", "plan_private:upsert"]);
    expect(calls[0]?.payload).toMatchObject({
      host_id: HOST,
      status: "draft",
      title: "Sunday cricket",
    });
    expect(calls[1]?.payload).toEqual({
      plan_id: PLAN,
      meeting_point_text: "Gate 2",
      maps_url: "https://maps.example.com/?q=1",
    });
    expect(calls[1]?.options).toEqual({ onConflict: "plan_id" });
  });

  it("publishes last: plan row, meeting point, then the switch to published", async () => {
    const { client, calls } = happyDb();
    const result = await persistPlan(client, {
      hostId: HOST,
      existing: null,
      data,
      intent: "publish",
    });

    expect(result).toEqual({
      planId: PLAN,
      status: "published",
      created: true,
      publishedNow: true,
      hostCheckRequired: false,
    });
    expect(calls.map((c) => `${c.table}:${c.op}`)).toEqual([
      "plans:insert",
      "plan_private:upsert",
      "plans:update",
    ]);
    // The new plan always goes in as a draft; publishing is a separate, final step.
    expect(calls[0]?.payload).toMatchObject({ status: "draft" });
    expect(calls[2]?.payload).toEqual({ status: "published" });
  });

  it("puts a crew on the new plan, so the crew is invited when it goes live", async () => {
    const { client, calls } = happyDb();
    const CREW = "88888888-8888-4888-8888-888888888888";
    await persistPlan(client, {
      hostId: HOST,
      existing: null,
      data,
      intent: "publish",
      crewId: CREW,
    });
    expect(calls[0]?.payload).toMatchObject({ status: "draft", crew_id: CREW });
  });

  it("writes no crew column at all for an ordinary plan", async () => {
    const { client, calls } = happyDb();
    await persistPlan(client, { hostId: HOST, existing: null, data, intent: "draft" });
    expect(calls[0]?.payload).not.toHaveProperty("crew_id");
  });

  it("never changes the crew of a plan that already exists", async () => {
    const { client, calls } = happyDb();
    await persistPlan(client, {
      hostId: HOST,
      existing: existing(),
      data,
      intent: "draft",
      crewId: "88888888-8888-4888-8888-888888888888",
    });
    expect(JSON.stringify(calls.map((c) => c.payload))).not.toContain("crew_id");
  });

  it("skips the private row when there is nothing private to store", async () => {
    const { client, calls } = happyDb();
    await persistPlan(client, {
      hostId: HOST,
      existing: null,
      data: { ...data, meetingPoint: null, mapsUrl: null },
      intent: "draft",
    });
    expect(calls.map((c) => c.table)).toEqual(["plans"]);
  });

  it("reports a plan that is full the moment it goes live", async () => {
    const { client } = happyDb("full");
    const result = await persistPlan(client, {
      hostId: HOST,
      existing: null,
      data,
      intent: "publish",
    });
    expect(result.status).toBe("full");
  });

  it("throws the database's code when the insert is refused", async () => {
    const { client } = fakeSupabase(() => ({
      error: { message: "new row violates row-level security policy", code: "42501" },
    }));
    await expect(
      persistPlan(client, { hostId: HOST, existing: null, data, intent: "draft" }),
    ).rejects.toMatchObject({ name: "MaholDbError", code: "unknown", sqlState: "42501" });
  });
});

describe("persistPlan: a host whose ID isn't checked", () => {
  it("keeps the plan as a draft and says so, instead of losing it", async () => {
    const db = fakeSupabase((call: RecordedCall) => {
      if (call.table === "plans" && call.op === "insert") return { data: { id: PLAN } };
      if (call.table === "plans" && call.op === "update")
        return { error: { message: "host_check_required", code: "42501" } };
      return {};
    });
    expect(
      await persistPlan(db.client, { hostId: HOST, existing: null, data, intent: "publish" }),
    ).toEqual({
      planId: PLAN,
      status: "draft",
      created: true,
      publishedNow: false,
      hostCheckRequired: true,
    });
    expect(db.calls.map((c) => `${c.table}.${c.op}`)).toContain("plan_private.upsert");
  });
});

describe("persistPlan: a stored plan", () => {
  it("a draft can change its audience, and publishing it does not insert again", async () => {
    const { client, calls } = happyDb();
    const result = await persistPlan(client, {
      hostId: HOST,
      existing: existing(),
      data,
      intent: "publish",
    });
    expect(result).toEqual({
      planId: PLAN,
      status: "published",
      created: false,
      publishedNow: true,
      hostCheckRequired: false,
    });
    expect(calls.map((c) => `${c.table}:${c.op}`)).toEqual([
      "plans:update",
      "plan_private:upsert",
      "plans:update",
    ]);
    expect(calls[0]?.payload).toHaveProperty("audience", "family");
    expect(calls[0]?.filters).toContainEqual({ kind: "eq", column: "id", value: PLAN });
  });

  it("a live plan never sends its audience, and is never 'published' again", async () => {
    const { client, calls } = happyDb();
    const result = await persistPlan(client, {
      hostId: HOST,
      existing: existing({ status: "published" }),
      data,
      intent: "draft",
    });
    expect(result).toEqual({
      planId: PLAN,
      status: "published",
      created: false,
      publishedNow: false,
      hostCheckRequired: false,
    });
    expect(calls[0]?.payload).not.toHaveProperty("audience");
    expect(calls.map((c) => `${c.table}:${c.op}`)).toEqual(["plans:update", "plan_private:upsert"]);
  });

  it("clears the private row when the host removes the meeting point", async () => {
    const { client, calls } = happyDb();
    await persistPlan(client, {
      hostId: HOST,
      existing: existing({ status: "published" }),
      data: { ...data, meetingPoint: null, mapsUrl: null },
      intent: "draft",
    });
    expect(calls[1]?.payload).toEqual({ plan_id: PLAN, meeting_point_text: null, maps_url: null });
  });

  it("says plan_not_found when the update touches no row (not yours, or gone)", async () => {
    const { client } = fakeSupabase(() => ({}));
    await expect(
      persistPlan(client, { hostId: HOST, existing: existing(), data, intent: "draft" }),
    ).rejects.toMatchObject({ code: "plan_not_found" });
  });

  it("says plan_not_found when publishing touches no row", async () => {
    const { client } = fakeSupabase((call) =>
      call.op === "update" && (call.payload as { status?: string }).status === "published"
        ? {}
        : { data: { id: PLAN, status: "draft" } },
    );
    const failure = await persistPlan(client, {
      hostId: HOST,
      existing: existing(),
      data,
      intent: "publish",
    }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(MaholDbError);
    expect(failure).toMatchObject({ code: "plan_not_found" });
  });

  it("throws the database's code when an update, the private row or the publish step is refused", async () => {
    for (const refusedTable of ["plans", "plan_private"] as const) {
      const { client } = fakeSupabase((call) =>
        call.table === refusedTable
          ? { error: { message: "capacity_below_taken" } }
          : { data: { id: PLAN } },
      );
      await expect(
        persistPlan(client, { hostId: HOST, existing: existing(), data, intent: "draft" }),
      ).rejects.toMatchObject({ code: "capacity_below_taken" });
    }
    const { client } = fakeSupabase((call) =>
      call.op === "update" && (call.payload as { status?: string }).status === "published"
        ? { error: { message: "invalid_status_transition" } }
        : { data: { id: PLAN } },
    );
    await expect(
      persistPlan(client, { hostId: HOST, existing: existing(), data, intent: "publish" }),
    ).rejects.toMatchObject({ code: "invalid_status_transition" });
  });
});

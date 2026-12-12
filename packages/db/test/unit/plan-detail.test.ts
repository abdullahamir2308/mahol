import { describe, expect, it } from "vitest";
import {
  getPlanDetail,
  getPublicProfiles,
  PLAN_DETAIL_COLUMNS,
  PUBLIC_PROFILES_BATCH,
} from "../../src/plan-detail";
import { createFakeClient } from "./fake-client";

const PLAN = "33333333-3333-4333-8333-333333333333";
const HOST = "44444444-4444-4444-8444-444444444444";
const ME = "55555555-5555-4555-8555-555555555555";
const HIDDEN = "66666666-6666-4666-8666-666666666666";

const plan = { id: PLAN, host_id: HOST, title: "Cricket", status: "published" };
const members = [
  { id: "m1", plan_id: PLAN, user_id: HOST, role: "host", status: "approved" },
  { id: "m2", plan_id: PLAN, user_id: ME, role: "member", status: "approved" },
  { id: "m3", plan_id: PLAN, user_id: HIDDEN, role: "member", status: "approved" },
];
const profiles = [
  { id: HOST, first_name: "Ahmed", last_initial: "K" },
  { id: ME, first_name: "Bilal", last_initial: "A" },
];

describe("getPlanDetail", () => {
  it("returns null for a non-uuid without querying", async () => {
    const { client, queries } = createFakeClient({});
    expect(await getPlanDetail(client, "not-a-uuid")).toBeNull();
    expect(queries).toHaveLength(0);
  });

  it("returns null when RLS hides the plan (or it does not exist)", async () => {
    const { client, queries } = createFakeClient({ plans: [{ data: null, error: null }] });
    expect(await getPlanDetail(client, PLAN)).toBeNull();
    expect(queries.map((q) => q.table)).toEqual(["plans"]);
    expect(queries[0]?.calls).toEqual([
      ["select", PLAN_DETAIL_COLUMNS],
      ["eq", "id", PLAN],
      ["maybeSingle"],
    ]);
  });

  it("assembles plan, host, members with profiles, meeting point and viewer membership", async () => {
    const { client, queries, rpcCalls } = createFakeClient({
      plans: [{ data: plan, error: null }],
      plan_members: [{ data: members, error: null }],
      plan_private: [
        {
          data: { meeting_point_text: "Gate 2", maps_url: "https://maps.google.com/?q=1,2" },
          error: null,
        },
      ],
      "rpc:get_public_profiles": [{ data: profiles, error: null }],
    });

    const detail = await getPlanDetail(client, PLAN, { viewerId: ME });
    expect(detail).not.toBeNull();
    expect(detail?.host?.first_name).toBe("Ahmed");
    expect(detail?.members.map((m) => m.profile?.first_name ?? null)).toEqual([
      "Ahmed",
      "Bilal",
      null,
    ]);
    expect(detail?.approvedCount).toBe(2);
    expect(detail?.viewerMembership?.id).toBe("m2");
    expect(detail?.isHost).toBe(false);
    expect(detail?.meetingPoint?.meeting_point_text).toBe("Gate 2");

    expect(queries.find((q) => q.table === "public_profiles")).toBeUndefined();
    expect(rpcCalls).toEqual([{ fn: "get_public_profiles", args: { p_ids: [HOST, ME, HIDDEN] } }]);
    expect(queries.find((q) => q.table === "plan_private")?.calls).toContainEqual([
      "eq",
      "plan_id",
      PLAN,
    ]);
  });

  it("meeting point is null when RLS withholds it; host flag works", async () => {
    const { client } = createFakeClient({
      plans: [{ data: plan, error: null }],
      plan_members: [{ data: [members[0]], error: null }],
      plan_private: [{ data: null, error: null }],
      "rpc:get_public_profiles": [{ data: [profiles[0]], error: null }],
    });
    const detail = await getPlanDetail(client, PLAN, { viewerId: HOST });
    expect(detail?.meetingPoint).toBeNull();
    expect(detail?.isHost).toBe(true);
    expect(detail?.viewerMembership?.role).toBe("host");
  });

  it("throws MaholDbError when a sub-query fails", async () => {
    const { client } = createFakeClient({
      plans: [{ data: plan, error: null }],
      plan_members: [{ data: null, error: { message: "boom", code: "XX000" } }],
      plan_private: [{ data: null, error: null }],
    });
    await expect(getPlanDetail(client, PLAN)).rejects.toMatchObject({
      name: "MaholDbError",
      sqlState: "XX000",
    });
  });
});

describe("getPublicProfiles", () => {
  it("skips the query for an empty or invalid id list", async () => {
    const { client, queries } = createFakeClient({});
    expect((await getPublicProfiles(client, ["nope"])).size).toBe(0);
    expect(queries).toHaveLength(0);
  });

  it("dedupes ids and calls the RPC (the view is not readable by clients)", async () => {
    const { client, queries, rpcCalls } = createFakeClient({
      "rpc:get_public_profiles": [{ data: profiles, error: null }],
    });
    const map = await getPublicProfiles(client, [HOST, HOST, ME]);
    expect(map.get(ME)?.first_name).toBe("Bilal");
    expect(queries).toHaveLength(0);
    expect(rpcCalls).toEqual([{ fn: "get_public_profiles", args: { p_ids: [HOST, ME] } }]);
  });

  it("splits long id lists into batches the RPC accepts", async () => {
    const ids = Array.from(
      { length: 120 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    const { client, rpcCalls } = createFakeClient({
      "rpc:get_public_profiles": [
        { data: [{ id: ids[0], first_name: "A" }], error: null },
        { data: [{ id: ids[60], first_name: "B" }], error: null },
        { data: [], error: null },
      ],
    });
    const map = await getPublicProfiles(client, ids);
    expect(rpcCalls.map((c) => (c.args as { p_ids: string[] }).p_ids.length)).toEqual([
      PUBLIC_PROFILES_BATCH,
      PUBLIC_PROFILES_BATCH,
      20,
    ]);
    expect([...map.keys()]).toEqual([ids[0], ids[60]]);
  });

  it("throws MaholDbError when the RPC fails (e.g. anon: permission denied)", async () => {
    const { client } = createFakeClient({
      "rpc:get_public_profiles": [
        { data: null, error: { message: "permission denied for function", code: "42501" } },
      ],
    });
    await expect(getPublicProfiles(client, [HOST])).rejects.toMatchObject({
      name: "MaholDbError",
      sqlState: "42501",
    });
  });
});

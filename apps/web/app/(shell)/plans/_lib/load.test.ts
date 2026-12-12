import { describe, expect, it } from "vitest";
import { fakeSupabase, type RecordedCall } from "./fake-supabase";
import { loadMyPlans, toMyPlan } from "./load";

const ME = "00000000-0000-4000-8000-000000000001";
const HOST = "00000000-0000-4000-8000-000000000005";
const NOW = new Date("2026-12-12T08:00:00.000Z");

function row(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    host_id: ME,
    category_id: "c1",
    title: `Plan ${id}`,
    starts_at: "2026-12-20T13:00:00.000Z",
    ends_at: null,
    status: "published",
    audience: "family",
    area_name: "F-9",
    capacity: 8,
    spots_taken: 2,
    waitlist_count: 1,
    cost_per_person_pkr: 500,
    ...over,
  };
}

const CATEGORIES = [{ id: "c1", slug: "sports", name_en: "Sports", name_ur: "کھیل" }];

function db(over: {
  hosted?: unknown[];
  joined?: unknown[];
  requested?: unknown[];
  profiles?: unknown[];
  error?: { table: string };
}) {
  return fakeSupabase(
    (call: RecordedCall) => {
      if (over.error?.table === call.table) return { error: { message: "boom", code: "XX000" } };
      if (call.table === "categories") return { data: CATEGORIES };
      if (call.table === "plans") return { data: over.hosted ?? [] };
      if (call.table === "plan_members" && call.columns === "plan_id")
        return { data: over.requested ?? [] };
      if (call.table === "plan_members") return { data: over.joined ?? [] };
      return {};
    },
    // Profiles come from the get_public_profiles RPC (the view is closed to clients).
    (name) => (name === "get_public_profiles" ? { data: over.profiles ?? [] } : undefined),
  );
}

describe("toMyPlan", () => {
  it("maps database columns to the card's fields", () => {
    expect(toMyPlan(row("a") as Parameters<typeof toMyPlan>[0])).toMatchObject({
      id: "a",
      hostId: ME,
      startsAt: "2026-12-20T13:00:00.000Z",
      spotsTaken: 2,
      waitlistCount: 1,
      costPerPersonPkr: 500,
    });
  });
});

describe("loadMyPlans", () => {
  it("puts hosted and joined plans in their tabs and counts requests waiting on each hosted plan", async () => {
    const { client, calls, rpcCalls } = db({
      hosted: [
        row("h1"),
        row("draft1", { status: "draft" }),
        row("old", { starts_at: "2026-11-01T10:00:00.000Z" }),
      ],
      joined: [{ status: "approved", plan: row("g1", { host_id: HOST }) }],
      requested: [{ plan_id: "h1" }, { plan_id: "h1" }],
      profiles: [{ id: HOST, first_name: "Ali", last_initial: "R" }],
    });
    const data = await loadMyPlans(client, ME, "en", NOW);

    expect(data.buckets.hosting.map((e) => e.plan.id).sort()).toEqual(["draft1", "h1"]);
    expect(data.buckets.going.map((e) => e.plan.id)).toEqual(["g1"]);
    expect(data.buckets.past.map((e) => e.plan.id)).toEqual(["old"]);
    expect(data.pending.get("h1")).toBe(2);
    expect(data.hosts.get(HOST)?.first_name).toBe("Ali");
    expect(rpcCalls).toEqual([{ name: "get_public_profiles", args: { p_ids: [HOST] } }]);
    expect(data.categories).toEqual([{ id: "c1", slug: "sports", name: "Sports" }]);

    // Only live hosted plans are asked about (a draft cannot have requests).
    const pendingCall = calls.find((c) => c.table === "plan_members" && c.columns === "plan_id");
    expect(pendingCall?.filters).toContainEqual({ kind: "in", column: "plan_id", value: ["h1"] });
  });

  it("reads the plans the person hosts by host_id, newest first, and their open memberships", async () => {
    const { client, calls } = db({});
    await loadMyPlans(client, ME, "ur", NOW);
    const hosted = calls.find((c) => c.table === "plans");
    expect(hosted?.filters).toEqual([{ kind: "eq", column: "host_id", value: ME }]);
    const joined = calls.find((c) => c.table === "plan_members");
    expect(joined?.filters).toContainEqual({ kind: "eq", column: "user_id", value: ME });
    expect(joined?.filters).toContainEqual({ kind: "eq", column: "role", value: "member" });
    expect(joined?.filters).toContainEqual({
      kind: "in",
      column: "status",
      value: ["requested", "approved", "waitlisted"],
    });
  });

  it("skips the request count when there is no live hosted plan", async () => {
    const { client, calls } = db({ hosted: [row("draft1", { status: "draft" })] });
    const data = await loadMyPlans(client, ME, "en", NOW);
    expect(data.pending.size).toBe(0);
    expect(calls.some((c) => c.table === "plan_members" && c.columns === "plan_id")).toBe(false);
  });

  it("names categories in Urdu for an Urdu reader", async () => {
    const { client } = db({});
    const data = await loadMyPlans(client, ME, "ur", NOW);
    expect(data.categories[0]?.name).toBe("کھیل");
  });

  it("fails loudly when the database refuses a read", async () => {
    for (const table of ["plans", "plan_members"]) {
      const { client } = db({
        hosted: [row("h1")],
        error: { table },
      });
      await expect(loadMyPlans(client, ME, "en", NOW)).rejects.toMatchObject({
        name: "MaholDbError",
      });
    }
  });
});

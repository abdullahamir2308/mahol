import { chainStub } from "@/lib/testing/chain-stub";
import type * as DbModule from "@mahol/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const HOST = "00000000-0000-4000-8000-0000000000a0";
const ME = "00000000-0000-4000-8000-0000000000b1";
const PEER = "00000000-0000-4000-8000-0000000000b2";
const NOSHOW = "00000000-0000-4000-8000-0000000000b3";
const PLAN = "99999999-9999-4999-8999-999999999999";

const mocks = vi.hoisted(() => ({ detail: vi.fn() }));
vi.mock("@mahol/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  getPlanDetail: mocks.detail,
}));

const { loadAfterPlan } = await import("./load");

const profile = (first: string | null, initial = "K") => ({
  first_name: first,
  last_initial: initial,
});
const member = (userId: string, name: string | null, status = "approved", role = "member") => ({
  user_id: userId,
  role,
  status,
  profile: profile(name),
});

function detail(overrides: Record<string, unknown> = {}) {
  return {
    plan: {
      id: PLAN,
      title: "Saturday walk",
      host_id: HOST,
      category_id: "cat-1",
      starts_at: "2026-12-20T05:00:00.000Z",
      ends_at: "2026-12-20T08:00:00.000Z",
      status: "published",
      cover_path: null,
      cover_preset: null,
      cover_color: null,
    },
    isHost: false,
    viewerMembership: { role: "member", status: "approved" },
    host: profile("Fahad", "F"),
    members: [
      member(ME, "Maryam"),
      member(PEER, "Zainab", "approved"),
      member(NOSHOW, "Hira", "requested"),
    ],
    ...overrides,
  };
}

const NOW = new Date("2026-12-20T12:00:00.000Z"); // after the plan ended

function db(rows: Record<string, unknown>) {
  return chainStub((table: string) => {
    return { data: rows[table.startsWith("rpc:") ? "rpc" : table] ?? null };
  });
}

beforeEach(() => mocks.detail.mockReset());

describe("loadAfterPlan", () => {
  it("is unavailable for a plan the viewer can't see", async () => {
    mocks.detail.mockResolvedValue(null);
    expect(await loadAfterPlan(db({}).client, ME, PLAN, NOW)).toEqual({ kind: "unavailable" });
  });

  it.each([
    ["no membership", { viewerMembership: null }],
    ["a pending request", { viewerMembership: { role: "member", status: "requested" } }],
    ["a cancelled membership", { viewerMembership: { role: "member", status: "cancelled" } }],
    ["a waitlisted membership", { viewerMembership: { role: "member", status: "waitlisted" } }],
  ])("is unavailable for someone with %s, the same as a missing plan", async (_name, overrides) => {
    mocks.detail.mockResolvedValue(detail(overrides));
    expect(await loadAfterPlan(db({}).client, ME, PLAN, NOW)).toEqual({ kind: "unavailable" });
  });

  it("gives a member their own mark and rating, the host and the others to follow, and no roster to mark", async () => {
    mocks.detail.mockResolvedValue(detail());
    const data = await loadAfterPlan(
      db({
        categories: { slug: "sports" },
        plan_members: [
          { user_id: ME, attended: true },
          { user_id: PEER, attended: null },
        ],
        ratings: { score: 4, comment: "Nice" },
        follows: [{ followee_id: PEER }],
        crews: { id: "crew-1", name: "Walkers" },
      }).client,
      ME,
      PLAN,
      NOW,
    );
    expect(data.kind).toBe("ready");
    if (data.kind !== "ready") return;
    expect(data.role).toBe("member");
    expect(data.phase).toBe("ended");
    expect(data.myAttended).toBe(true);
    expect(data.myRating).toEqual({ score: 4, comment: "Nice" });
    expect(data.attendees).toEqual([]);
    expect(data.summary).toBeNull();
    expect(data.plan.categorySlug).toBe("sports");
    expect(data.people).toEqual([
      { userId: HOST, name: "Fahad F.", isHost: true, following: false },
      { userId: PEER, name: "Zainab K.", isHost: false, following: true },
    ]);
    expect(data.crew).toEqual({ id: "crew-1", name: "Walkers" });
  });

  it("gives the host the roster with each mark, the rating summary and nobody to follow but the joiners", async () => {
    mocks.detail.mockResolvedValue(
      detail({ isHost: true, viewerMembership: { role: "host", status: "approved" } }),
    );
    const data = await loadAfterPlan(
      db({
        categories: { slug: "sports" },
        plan_members: [
          { user_id: ME, attended: false },
          { user_id: PEER, attended: null },
        ],
        rpc: [{ ratings_count: 2, average_score: "4.5", comments: ["Lovely"] }],
      }).client,
      HOST,
      PLAN,
      NOW,
    );
    expect(data.kind).toBe("ready");
    if (data.kind !== "ready") return;
    expect(data.role).toBe("host");
    expect(data.attendees).toEqual([
      { userId: ME, name: "Maryam K.", attended: false },
      { userId: PEER, name: "Zainab K.", attended: null },
    ]);
    expect(data.summary).toEqual({ count: 2, average: 4.5, comments: ["Lovely"] });
    expect(data.myRating).toBeNull();
    expect(data.people.map((p) => p.userId)).toEqual([ME, PEER]);
  });

  it("has an empty summary when nobody has rated yet", async () => {
    mocks.detail.mockResolvedValue(
      detail({ isHost: true, viewerMembership: { role: "host", status: "approved" } }),
    );
    const data = await loadAfterPlan(db({ rpc: [] }).client, HOST, PLAN, NOW);
    if (data.kind !== "ready") throw new Error("expected ready");
    expect(data.summary).toEqual({ count: 0, average: null, comments: [] });
  });

  it("leaves out people whose profile is hidden from the viewer", async () => {
    mocks.detail.mockResolvedValue(detail({ members: [member(ME, "Maryam"), member(PEER, null)] }));
    const data = await loadAfterPlan(db({}).client, ME, PLAN, NOW);
    if (data.kind !== "ready") throw new Error("expected ready");
    expect(data.people.map((p) => p.userId)).toEqual([HOST]);
  });

  it("reports the phase of the plan's day", async () => {
    mocks.detail.mockResolvedValue(detail());
    const before = await loadAfterPlan(
      db({}).client,
      ME,
      PLAN,
      new Date("2026-12-20T04:00:00.000Z"),
    );
    const during = await loadAfterPlan(
      db({}).client,
      ME,
      PLAN,
      new Date("2026-12-20T06:00:00.000Z"),
    );
    const closed = await loadAfterPlan(
      db({}).client,
      ME,
      PLAN,
      new Date("2027-01-20T06:00:00.000Z"),
    );
    expect([before, during, closed].map((d) => (d.kind === "ready" ? d.phase : d.kind))).toEqual([
      "upcoming",
      "in_progress",
      "closed",
    ]);
  });

  it("throws when a read fails, so the page shows the error boundary rather than a wrong state", async () => {
    mocks.detail.mockResolvedValue(detail());
    const stub = chainStub({ error: { message: "boom", code: "XX000" } });
    await expect(loadAfterPlan(stub.client, ME, PLAN, NOW)).rejects.toThrow();
  });
});

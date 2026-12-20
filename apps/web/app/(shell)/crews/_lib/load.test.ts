import { chainStub, type StubCall } from "@/lib/testing/chain-stub";
import type * as DbModule from "@mahol/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ME = "00000000-0000-4000-8000-0000000000b1";
const OWNER = "00000000-0000-4000-8000-0000000000a0";
const CREW = "88888888-8888-4888-8888-888888888888";
const NOW = new Date("2026-12-20T12:00:00.000Z");

const mocks = vi.hoisted(() => ({ profiles: vi.fn() }));
vi.mock("@mahol/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  getPublicProfiles: mocks.profiles,
}));

const { loadCrew, loadMyCrews } = await import("./load");

beforeEach(() => mocks.profiles.mockReset());

describe("loadMyCrews", () => {
  it("lists the person's crews with how many are in each, newest first", async () => {
    const stub = chainStub((table: string, calls: StubCall[]) => {
      const joined = calls.some(
        (c) => c.method === "select" && String(c.args[0]).includes("crew:crews"),
      );
      if (table === "crew_members" && joined) {
        return {
          data: [
            {
              created_at: "2026-12-19T10:00:00Z",
              crew: { id: "c2", name: "Walkers", category_id: "cat" },
            },
            {
              created_at: "2026-12-10T10:00:00Z",
              crew: { id: "c1", name: "Cricket", category_id: "cat" },
            },
          ],
        };
      }
      return { data: [{ crew_id: "c1" }, { crew_id: "c1" }, { crew_id: "c1" }, { crew_id: "c2" }] };
    });
    expect(await loadMyCrews(stub.client, ME)).toEqual([
      { id: "c2", name: "Walkers", categoryId: "cat", memberCount: 1 },
      { id: "c1", name: "Cricket", categoryId: "cat", memberCount: 3 },
    ]);
    expect(stub.callsOf("order")[0]).toEqual(["created_at", { ascending: false }]);
    expect(stub.callsOf("eq")[0]).toEqual(["user_id", ME]);
  });

  it("is empty for a person in no crew, with a single query", async () => {
    const stub = chainStub({ data: [] });
    expect(await loadMyCrews(stub.client, ME)).toEqual([]);
    expect(stub.callsOf("from")).toEqual([["crew_members"]]);
  });

  it("throws on a database error", async () => {
    await expect(loadMyCrews(chainStub({ error: { message: "x" } }).client, ME)).rejects.toThrow();
  });
});

describe("loadCrew", () => {
  const crewRow = {
    id: CREW,
    name: "Saturday walkers",
    category_id: "cat",
    city_id: "city",
    created_from_plan_id: "plan-1",
    owner_id: OWNER,
  };
  const planRow = (id: string, status = "published") => ({
    id,
    title: `Plan ${id}`,
    starts_at: "2026-12-25T10:00:00Z",
    status,
    audience: "family",
    area_name: "F-9",
    capacity: 6,
    spots_taken: 2,
    cost_per_person_pkr: 0,
    category_id: "cat",
    cover_path: null,
    cover_preset: null,
    cover_color: null,
  });

  function crewDb(overrides: Partial<Record<string, unknown>> = {}) {
    const rows: Record<string, unknown> = {
      crews: crewRow,
      crew_members: [
        { user_id: OWNER, role: "owner", created_at: "2026-12-10T00:00:00Z" },
        { user_id: ME, role: "member", created_at: "2026-12-11T00:00:00Z" },
        { user_id: "hidden", role: "member", created_at: "2026-12-12T00:00:00Z" },
      ],
      plans: [planRow("p2")],
      ...overrides,
    };
    return chainStub((table: string, calls: StubCall[]) => {
      if (table === "plans" && calls.some((c) => c.method === "maybeSingle")) {
        return { data: { title: "Where it started" } };
      }
      return { data: rows[table] ?? null };
    });
  }

  beforeEach(() => {
    mocks.profiles.mockResolvedValue(
      new Map([
        [OWNER, { first_name: "Fahad", last_initial: "F" }],
        [ME, { first_name: "Maryam", last_initial: "T" }],
      ]),
    );
  });

  it("is null for a crew that does not exist or one the viewer is not in (same answer)", async () => {
    expect(await loadCrew(crewDb({ crews: null }).client, ME, CREW, NOW)).toBeNull();
  });

  it("returns the members with owner and self marked, hidden profiles unnamed, and upcoming plans", async () => {
    const crew = await loadCrew(crewDb().client, ME, CREW, NOW);
    expect(crew).not.toBeNull();
    expect(crew!.name).toBe("Saturday walkers");
    expect(crew!.startedFrom).toBe("Where it started");
    expect(crew!.members).toEqual([
      { userId: OWNER, name: "Fahad F.", isOwner: true, isSelf: false },
      { userId: ME, name: "Maryam T.", isOwner: false, isSelf: true },
      { userId: "hidden", name: null, isOwner: false, isSelf: false },
    ]);
    expect(crew!.upcoming.map((p) => p.id)).toEqual(["p2"]);
  });

  it("asks only for live plans that have not started", async () => {
    const stub = crewDb();
    await loadCrew(stub.client, ME, CREW, NOW);
    expect(stub.callsOf("in")).toContainEqual(["status", ["published", "full"]]);
    expect(stub.callsOf("gt")).toContainEqual(["starts_at", NOW.toISOString()]);
  });

  it("has no 'started from' for a crew whose first plan is gone", async () => {
    const crew = await loadCrew(
      crewDb({ crews: { ...crewRow, created_from_plan_id: null } }).client,
      ME,
      CREW,
      NOW,
    );
    expect(crew!.startedFrom).toBeNull();
  });
});

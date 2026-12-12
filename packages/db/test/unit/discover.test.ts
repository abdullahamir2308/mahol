import { describe, expect, it } from "vitest";
import { decodeCursor, encodeCursor } from "../../src/cursor";
import {
  buildDiscoverQuery,
  DISCOVER_COLUMNS,
  DISCOVER_DEFAULT_LIMIT,
  DISCOVER_MAX_LIMIT,
  discoverPlans,
} from "../../src/discover";
import { MaholDbError } from "../../src/errors";
import { createFakeClient } from "./fake-client";

const CITY = "11111111-1111-4111-8111-111111111111";
const CATEGORY = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2027-01-10T00:00:00.000Z");

function planRow(n: number) {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    starts_at: `2027-01-${String(10 + n).padStart(2, "0")}T10:00:00.123456+00:00`,
    title: `Plan ${n}`,
  };
}

describe("buildDiscoverQuery", () => {
  it("applies defaults", () => {
    const q = buildDiscoverQuery({ cityId: CITY }, NOW);
    expect(q).toEqual({
      cityId: CITY,
      categoryId: null,
      fromIso: NOW.toISOString(),
      toIso: null,
      statuses: ["published", "full"],
      limit: DISCOVER_DEFAULT_LIMIT,
      after: null,
    });
  });

  it("accepts a category, a date range and excludes full plans on request", () => {
    const q = buildDiscoverQuery(
      {
        cityId: CITY,
        categoryId: CATEGORY,
        from: "2027-02-01T00:00:00Z",
        to: new Date("2027-02-08T00:00:00Z"),
        includeFull: false,
      },
      NOW,
    );
    expect(q.categoryId).toBe(CATEGORY);
    expect(q.fromIso).toBe("2027-02-01T00:00:00Z");
    expect(q.toIso).toBe("2027-02-08T00:00:00.000Z");
    expect(q.statuses).toEqual(["published"]);
  });

  it("clamps the page size", () => {
    expect(buildDiscoverQuery({ cityId: CITY, limit: 0 }, NOW).limit).toBe(1);
    expect(buildDiscoverQuery({ cityId: CITY, limit: 10_000 }, NOW).limit).toBe(DISCOVER_MAX_LIMIT);
    expect(buildDiscoverQuery({ cityId: CITY, limit: Number.NaN }, NOW).limit).toBe(
      DISCOVER_DEFAULT_LIMIT,
    );
    expect(buildDiscoverQuery({ cityId: CITY, limit: 7.9 }, NOW).limit).toBe(7);
  });

  it("rejects invalid input", () => {
    expect(() => buildDiscoverQuery({ cityId: "lahore" }, NOW)).toThrow(RangeError);
    expect(() => buildDiscoverQuery({ cityId: CITY, categoryId: "sports" }, NOW)).toThrow(
      RangeError,
    );
    expect(() => buildDiscoverQuery({ cityId: CITY, from: "tomorrow" }, NOW)).toThrow(RangeError);
    expect(() => buildDiscoverQuery({ cityId: CITY, from: new Date("nope") }, NOW)).toThrow(
      RangeError,
    );
    expect(() =>
      buildDiscoverQuery(
        { cityId: CITY, from: "2027-02-08T00:00:00Z", to: "2027-02-01T00:00:00Z" },
        NOW,
      ),
    ).toThrow(/after/);
  });

  it("ignores a tampered cursor instead of failing", () => {
    expect(buildDiscoverQuery({ cityId: CITY, cursor: "garbage" }, NOW).after).toBeNull();
  });
});

describe("discoverPlans", () => {
  it("queries plans with filters, keyset order and limit + 1", async () => {
    const { client, queries } = createFakeClient({
      plans: [{ data: [planRow(1), planRow(2)], error: null }],
    });
    const page = await discoverPlans(
      client,
      { cityId: CITY, categoryId: CATEGORY, to: "2027-03-01T00:00:00Z", limit: 5 },
      NOW,
    );

    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBeNull();
    expect(queries).toHaveLength(1);
    expect(queries[0]?.table).toBe("plans");
    expect(queries[0]?.calls).toEqual([
      ["select", DISCOVER_COLUMNS],
      ["eq", "city_id", CITY],
      ["in", "status", ["published", "full"]],
      ["gte", "starts_at", NOW.toISOString()],
      ["lt", "starts_at", "2027-03-01T00:00:00Z"],
      ["eq", "category_id", CATEGORY],
      ["order", "starts_at", { ascending: true }],
      ["order", "id", { ascending: true }],
      ["limit", 6],
    ]);
  });

  it("never selects private meeting-point columns", () => {
    expect(DISCOVER_COLUMNS).not.toMatch(/meeting_point|maps_url/);
  });

  it("returns a cursor for the last item when there is another page", async () => {
    const rows = [planRow(1), planRow(2), planRow(3)];
    const { client } = createFakeClient({ plans: [{ data: rows, error: null }] });
    const page = await discoverPlans(client, { cityId: CITY, limit: 2 }, NOW);

    expect(page.items.map((p) => p.id)).toEqual([rows[0]?.id, rows[1]?.id]);
    expect(decodeCursor(page.nextCursor)).toEqual({
      startsAt: rows[1]?.starts_at,
      id: rows[1]?.id,
    });
  });

  it("continues after a cursor", async () => {
    const row = planRow(4);
    const cursor = encodeCursor({ startsAt: row.starts_at, id: row.id });
    const { client, queries } = createFakeClient({ plans: [{ data: [], error: null }] });
    const page = await discoverPlans(client, { cityId: CITY, cursor }, NOW);

    expect(page).toEqual({ items: [], nextCursor: null });
    expect(queries[0]?.calls).toContainEqual([
      "or",
      `starts_at.gt."${row.starts_at}",and(starts_at.eq."${row.starts_at}",id.gt.${row.id})`,
    ]);
  });

  it("maps database errors to MaholDbError", async () => {
    const { client } = createFakeClient({
      plans: [{ data: null, error: { message: "permission denied", code: "42501" } }],
    });
    await expect(discoverPlans(client, { cityId: CITY }, NOW)).rejects.toMatchObject({
      name: "MaholDbError",
      code: "unknown",
      sqlState: "42501",
    });
    await expect(
      Promise.reject(new MaholDbError("unknown", "x", null, null)),
    ).rejects.toBeInstanceOf(MaholDbError);
  });
});

import { describe, expect, it } from "vitest";
import { fillingFast, groupByDay } from "./day-groups";

// Saturday 19 Dec 2026, 10:00 in Karachi.
const NOW = new Date("2026-12-19T05:00:00Z");
const at = (iso: string, title = iso) => ({ starts_at: iso, title });

describe("groupByDay", () => {
  it("groups consecutive plans by Karachi day and marks today and tomorrow", () => {
    const groups = groupByDay(
      [
        at("2026-12-19T13:00:00Z"), // Sat 18:00 PKT
        at("2026-12-19T18:30:00Z"), // Sat 23:30 PKT
        at("2026-12-19T19:30:00Z"), // Sun 00:30 PKT (still the 19th in UTC)
        at("2026-12-25T10:00:00Z"),
      ],
      NOW,
    );
    expect(groups.map((g) => [g.key, g.relative, g.items.length])).toEqual([
      ["2026-12-19", "today", 2],
      ["2026-12-20", "tomorrow", 1],
      ["2026-12-25", "other", 1],
    ]);
  });

  it("keeps the given order and survives a bad date", () => {
    expect(groupByDay([at("nope")], NOW)[0]).toMatchObject({ key: "unknown", relative: "other" });
    expect(groupByDay([], NOW)).toEqual([]);
  });
});

describe("fillingFast", () => {
  const plan = (capacity: number, taken: number, status = "published") => ({
    capacity,
    spots_taken: taken,
    status,
  });
  it("keeps open plans with 1–2 spots left", () => {
    const list = [plan(6, 4), plan(6, 5), plan(6, 6, "full"), plan(6, 3), plan(2, 0)];
    expect(fillingFast(list)).toEqual([plan(6, 4), plan(6, 5), plan(2, 0)]);
  });
  it("respects the limit", () => {
    expect(
      fillingFast(
        Array.from({ length: 10 }, () => plan(4, 3)),
        3,
      ),
    ).toHaveLength(3);
  });
});

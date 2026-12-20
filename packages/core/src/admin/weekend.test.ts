import { describe, expect, it } from "vitest";
import {
  buildChecklist,
  plansToSeed,
  weekendCellStatus,
  weekendWindow,
  WEEKEND_TARGET_MAX,
  WEEKEND_TARGET_MIN,
} from "./weekend";

describe("weekendWindow (Saturday and Sunday in Karachi)", () => {
  it("from a Wednesday: the Saturday after", () => {
    const w = weekendWindow(new Date("2026-12-16T09:00:00+05:00")); // Wednesday
    expect(w.saturday).toBe("2026-12-19");
    expect(w.sunday).toBe("2026-12-20");
    expect(w.from.toISOString()).toBe("2026-12-18T19:00:00.000Z"); // Sat 00:00 +05
    expect(w.to.toISOString()).toBe("2026-12-20T19:00:00.000Z"); // Mon 00:00 +05
  });

  it("on a Saturday: that same weekend", () => {
    const w = weekendWindow(new Date("2026-12-19T23:30:00+05:00"));
    expect(w.saturday).toBe("2026-12-19");
  });

  it("on a Sunday: the weekend under way", () => {
    const w = weekendWindow(new Date("2026-12-20T10:00:00+05:00"));
    expect(w.saturday).toBe("2026-12-19");
    expect(w.sunday).toBe("2026-12-20");
  });

  it("from Monday 00:00: the next weekend", () => {
    expect(weekendWindow(new Date("2026-12-21T00:00:00+05:00")).saturday).toBe("2026-12-26");
  });

  it("uses the Karachi day, not the UTC day (Friday 23:00 UTC is already Saturday in Karachi)", () => {
    expect(weekendWindow(new Date("2026-12-18T20:00:00Z")).saturday).toBe("2026-12-19");
    expect(weekendWindow(new Date("2026-12-18T18:00:00Z")).saturday).toBe("2026-12-19"); // Friday 23:00 Karachi
  });

  it("crosses a year end", () => {
    const w = weekendWindow(new Date("2026-12-29T09:00:00+05:00")); // Tuesday
    expect(w.saturday).toBe("2027-01-02");
    expect(w.sunday).toBe("2027-01-03");
  });

  it("is always 48 hours", () => {
    const w = weekendWindow(new Date("2026-03-04T09:00:00+05:00"));
    expect(w.to.getTime() - w.from.getTime()).toBe(48 * 3_600_000);
  });
});

describe("cell status", () => {
  it("grades counts against the 15 to 20 target", () => {
    expect([WEEKEND_TARGET_MIN, WEEKEND_TARGET_MAX]).toEqual([15, 20]);
    expect(weekendCellStatus(0)).toBe("empty");
    expect(weekendCellStatus(-3)).toBe("empty");
    expect(weekendCellStatus(1)).toBe("needs_plans");
    expect(weekendCellStatus(14)).toBe("needs_plans");
    expect(weekendCellStatus(15)).toBe("on_target");
    expect(weekendCellStatus(20)).toBe("on_target");
    expect(weekendCellStatus(21)).toBe("over_target");
  });

  it("says how many plans to add", () => {
    expect(plansToSeed(0)).toBe(15);
    expect(plansToSeed(9)).toBe(6);
    expect(plansToSeed(15)).toBe(0);
    expect(plansToSeed(30)).toBe(0);
    expect(plansToSeed(-2)).toBe(15);
  });
});

describe("buildChecklist", () => {
  const cities = [
    { id: "c1", slug: "lahore", label: "Lahore" },
    { id: "c2", slug: "karachi", label: "Karachi" },
  ];
  const categories = [
    { id: "k1", slug: "sports", label: "Sports" },
    { id: "k2", slug: "food", label: "Food" },
  ];

  it("builds a row per city and a cell per category, with zero where nothing is counted", () => {
    const rows = buildChecklist(cities, categories, [
      { city_id: "c1", category_id: "k1", plans: 16 },
      { city_id: "c1", category_id: "k2", plans: 4 },
      { city_id: "c9", category_id: "k1", plans: 99 }, // a city that is not listed
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.city.slug).toBe("lahore");
    expect(rows[0]?.cells).toEqual([
      { categoryId: "k1", count: 16, status: "on_target", toSeed: 0 },
      { categoryId: "k2", count: 4, status: "needs_plans", toSeed: 11 },
    ]);
    expect(rows[0]?.total).toBe(20);
    expect(rows[0]?.cellsOnTarget).toBe(1);
    expect(rows[1]?.cells.every((cell) => cell.status === "empty" && cell.toSeed === 15)).toBe(
      true,
    );
    expect(rows[1]?.total).toBe(0);
  });

  it("adds up several rows for the same cell", () => {
    const rows = buildChecklist(cities.slice(0, 1), categories.slice(0, 1), [
      { city_id: "c1", category_id: "k1", plans: 7 },
      { city_id: "c1", category_id: "k1", plans: 9 },
    ]);
    expect(rows[0]?.cells[0]?.count).toBe(16);
  });
});

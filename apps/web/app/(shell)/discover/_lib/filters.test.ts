import { describe, expect, it } from "vitest";
import {
  clearFilters,
  discoverHref,
  findBySlug,
  hasActiveFilters,
  NO_FILTERS,
  parseDiscoverFilters,
  serializeFilters,
  windowFor,
  withFilter,
} from "./filters";

describe("parseDiscoverFilters", () => {
  it("reads city, category, preset and date", () => {
    expect(parseDiscoverFilters({ city: "lahore", category: "hiking", when: "weekend" })).toEqual({
      city: "lahore",
      category: "hiking",
      when: "weekend",
      date: null,
    });
    expect(parseDiscoverFilters({ date: "2026-12-20" })).toEqual({
      ...NO_FILTERS,
      date: "2026-12-20",
    });
  });

  it("returns no filters for an empty query", () => {
    expect(parseDiscoverFilters({})).toEqual(NO_FILTERS);
  });

  it("drops malformed and unknown values instead of throwing", () => {
    const f = parseDiscoverFilters({
      city: "La hore; drop table",
      category: "UPPER",
      when: "tomorrow",
      date: "2026-02-31",
    });
    expect(f).toEqual(NO_FILTERS);
    expect(parseDiscoverFilters({ city: "a".repeat(41) }).city).toBeNull();
    expect(parseDiscoverFilters({ city: "-bad" }).city).toBeNull();
    expect(parseDiscoverFilters({ date: "1999-01-01" }).date).toBeNull();
    expect(parseDiscoverFilters({ date: "2999-01-01" }).date).toBeNull();
  });

  it("takes the first value of a repeated parameter", () => {
    expect(parseDiscoverFilters({ city: ["islamabad", "lahore"] }).city).toBe("islamabad");
    expect(parseDiscoverFilters({ city: [] }).city).toBeNull();
  });

  it("a specific day wins over a preset", () => {
    const f = parseDiscoverFilters({ when: "weekend", date: "2026-12-20" });
    expect(f.when).toBeNull();
    expect(f.date).toBe("2026-12-20");
  });
});

describe("serializeFilters / discoverHref", () => {
  it("omits defaults and uses a stable key order", () => {
    expect(serializeFilters(NO_FILTERS)).toBe("");
    expect(discoverHref(NO_FILTERS)).toBe("/discover");
    expect(
      serializeFilters({ city: "lahore", category: "hiking", when: "next-week", date: null }),
    ).toBe("city=lahore&category=hiking&when=next-week");
    expect(discoverHref({ city: null, category: null, when: null, date: "2026-12-20" })).toBe(
      "/discover?date=2026-12-20",
    );
  });

  it("round-trips through parse", () => {
    const filters = { city: "islamabad", category: "board-games", when: null, date: "2026-12-20" };
    const query = Object.fromEntries(new URLSearchParams(serializeFilters(filters)));
    expect(parseDiscoverFilters(query)).toEqual(filters);
  });
});

describe("withFilter / clearFilters / hasActiveFilters", () => {
  it("choosing a preset clears the date and the other way round", () => {
    const withDate = withFilter(NO_FILTERS, { date: "2026-12-20" });
    expect(withFilter(withDate, { when: "weekend" })).toMatchObject({
      when: "weekend",
      date: null,
    });
    const withPreset = withFilter(NO_FILTERS, { when: "weekend" });
    expect(withFilter(withPreset, { date: "2026-12-20" })).toMatchObject({
      when: null,
      date: "2026-12-20",
    });
  });

  it("clearing a preset or date leaves the rest alone", () => {
    const f = { city: "lahore", category: "hiking", when: "weekend", date: null } as const;
    expect(withFilter(f, { when: null })).toEqual({ ...f, when: null });
  });

  it("clear keeps only the city", () => {
    expect(
      clearFilters({ city: "lahore", category: "hiking", when: "weekend", date: null }),
    ).toEqual({ ...NO_FILTERS, city: "lahore" });
  });

  it("the city alone is not an active filter", () => {
    expect(hasActiveFilters({ ...NO_FILTERS, city: "lahore" })).toBe(false);
    expect(hasActiveFilters({ ...NO_FILTERS, category: "hiking" })).toBe(true);
    expect(hasActiveFilters({ ...NO_FILTERS, when: "weekend" })).toBe(true);
    expect(hasActiveFilters({ ...NO_FILTERS, date: "2026-12-20" })).toBe(true);
  });
});

describe("windowFor", () => {
  const now = new Date("2026-12-16T05:00:00Z"); // Wed 10:00 PKT

  it("no filter: from now, no end", () => {
    expect(windowFor(NO_FILTERS, now)).toEqual({ from: now, to: null });
  });

  it("preset and date map to their windows", () => {
    expect(windowFor({ ...NO_FILTERS, when: "weekend" }, now)?.from.toISOString()).toBe(
      "2026-12-18T13:00:00.000Z",
    );
    expect(windowFor({ ...NO_FILTERS, date: "2026-12-20" }, now)?.to?.toISOString()).toBe(
      "2026-12-20T19:00:00.000Z",
    );
  });

  it("a day that is over has no window", () => {
    expect(windowFor({ ...NO_FILTERS, date: "2026-12-01" }, now)).toBeNull();
  });
});

describe("findBySlug", () => {
  const list = [{ slug: "lahore" }, { slug: "karachi" }];
  it("finds by slug and tolerates null", () => {
    expect(findBySlug(list, "karachi")).toBe(list[1]);
    expect(findBySlug(list, "nowhere")).toBeNull();
    expect(findBySlug(list, null)).toBeNull();
  });
});

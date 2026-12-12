import type { PublicPlan, PublicPlanFull } from "@mahol/db";
import { describe, expect, it } from "vitest";
import { buildOgCard, isOgRenderable, truncate, type OgText } from "./card";

const text: OgText = {
  genericTitle: "Plans with open spots",
  genericSubtitle: "Find your people, find your plan.",
  full: "This plan is full",
  free: "Free",
  spotsLeft: (n) => `${n} ${n === 1 ? "spot" : "spots"} left`,
  when: (d) => `when:${d.toISOString()}`,
  cost: (pkr) => `PKR ${pkr} per person`,
};

const plan = (patch: Partial<PublicPlanFull> = {}): PublicPlanFull => ({
  id: "b1e894ce-effd-48cd-b472-14a9ee37cbb2",
  audience: "family",
  restricted: false,
  title: "Sunday cricket",
  category_id: "c",
  category_slug: "sports",
  category_name_en: "Sports",
  category_name_ur: "کھیل",
  city_id: "x",
  city_slug: "islamabad",
  city_name_en: "Islamabad",
  city_name_ur: "اسلام آباد",
  starts_at: "2026-12-20T13:00:00Z",
  ends_at: null,
  area_name: "F-7 Markaz",
  cost_per_person_pkr: 500,
  capacity: 8,
  spots_left: 3,
  host_first_name: "Fahad",
  host_last_initial: null,
  cover_path: null,
  cover_preset: null,
  cover_color: null,
  ...patch,
});

describe("buildOgCard", () => {
  it("a public plan: activity, date, area, spots left and cost", () => {
    expect(buildOgCard(plan(), text)).toEqual({
      kind: "plan",
      title: "Sunday cricket",
      category: "Sports",
      when: "when:2026-12-20T13:00:00.000Z",
      where: "F-7 Markaz, Islamabad",
      spots: { filled: 5, total: 8, label: "3 spots left" },
      cost: "PKR 500 per person",
    });
  });

  it("singular, full and free", () => {
    expect(buildOgCard(plan({ spots_left: 1 }), text)).toMatchObject({
      spots: { label: "1 spot left" },
    });
    expect(buildOgCard(plan({ spots_left: 0 }), text)).toMatchObject({
      spots: { filled: 8, label: "This plan is full" },
    });
    expect(buildOgCard(plan({ cost_per_person_pkr: 0 }), text)).toMatchObject({ cost: "Free" });
  });

  it("restricted, missing and unknown plans all get the same generic card", () => {
    const generic = { kind: "generic", title: text.genericTitle, subtitle: text.genericSubtitle };
    const restricted: PublicPlan = { id: "x", audience: "women_only", restricted: true };
    expect(buildOgCard(restricted, text)).toEqual(generic);
    expect(buildOgCard({ ...restricted, audience: "men_only" }, text)).toEqual(generic);
    expect(buildOgCard(null, text)).toEqual(generic);
  });

  it("a title the card font cannot draw falls back to the category name", () => {
    expect(buildOgCard(plan({ title: "کرکٹ میچ" }), text)).toMatchObject({ title: "Sports" });
    expect(buildOgCard(plan({ title: "Cricket \u{1F3CF}" }), text)).toMatchObject({
      title: "Sports",
    });
  });

  it("an area it cannot draw is left out; no area, just the city", () => {
    expect(buildOgCard(plan({ area_name: "ایف سیون" }), text)).toMatchObject({
      where: "Islamabad",
    });
    expect(buildOgCard(plan({ area_name: null }), text)).toMatchObject({ where: "Islamabad" });
  });

  it("long titles are cut", () => {
    const card = buildOgCard(plan({ title: "x".repeat(200) }), text);
    expect(card.kind === "plan" && [...card.title].length).toBe(70);
  });

  it("carries no private field: nothing but public text reaches the card", () => {
    const json = JSON.stringify(buildOgCard(plan(), text));
    expect(json).not.toMatch(/meeting|maps|description|host/i);
  });
});

describe("isOgRenderable / truncate", () => {
  it("accepts Latin text and common punctuation, rejects Urdu and emoji", () => {
    expect(isOgRenderable("Hike & picnic - Margalla #7 (café)")).toBe(true);
    expect(isOgRenderable("Rs 500 – per person")).toBe(true);
    expect(isOgRenderable("ماحول")).toBe(false);
    expect(isOgRenderable("Party \u{1F389}")).toBe(false);
  });

  it("truncate keeps short text and adds an ellipsis to long text (by characters, not UTF-16 units)", () => {
    expect(truncate("short", 10)).toBe("short");
    expect(truncate("  padded  ", 10)).toBe("padded");
    expect(truncate("abcdefghij", 5)).toBe("abcd…");
    expect([...truncate("é".repeat(9), 4)]).toHaveLength(4);
  });
});

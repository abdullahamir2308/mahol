import type { PlanDetail, PublicPlanFull } from "@mahol/db";
import { describe, expect, it } from "vitest";
import { displayName, toCardAudience } from "./display";
import { fromPlanDetail, fromPublicPlan, safeMapsUrl, spotsLeft } from "./view";

const pub: PublicPlanFull = {
  id: "b1e894ce-effd-48cd-b472-14a9ee37cbb2",
  audience: "family",
  restricted: false,
  title: "Sunday cricket",
  category_id: "c1",
  category_slug: "sports",
  category_name_en: "Sports",
  category_name_ur: "کھیل",
  city_id: "x1",
  city_slug: "islamabad",
  city_name_en: "Islamabad",
  city_name_ur: "اسلام آباد",
  starts_at: "2026-12-20T13:00:00+00:00",
  ends_at: "2026-12-20T16:00:00+00:00",
  area_name: "F-7 Markaz",
  cost_per_person_pkr: 500,
  capacity: 8,
  spots_left: 3,
  host_first_name: "Fahad",
  host_last_initial: null,
  cover_path: null,
  cover_preset: null,
  cover_color: null,
};

describe("fromPublicPlan", () => {
  it("maps the public fields and leaves the private ones empty", () => {
    const view = fromPublicPlan(pub, "en");
    expect(view).toMatchObject({
      title: "Sunday cricket",
      categoryName: "Sports",
      categorySlug: "sports",
      cityName: "Islamabad",
      areaName: "F-7 Markaz",
      capacity: 8,
      spotsTaken: 5,
      status: "published",
      description: null,
      joinMode: null,
      skillLevel: null,
      costNote: null,
      host: { name: "Fahad", verified: false },
    });
  });

  it("uses the Urdu names for Urdu readers", () => {
    const view = fromPublicPlan(pub, "ur");
    expect(view.categoryName).toBe("کھیل");
    expect(view.cityName).toBe("اسلام آباد");
  });

  it("a plan with no spots left reads as full; never negative", () => {
    expect(fromPublicPlan({ ...pub, spots_left: 0 }, "en").status).toBe("full");
    expect(fromPublicPlan({ ...pub, spots_left: 12 }, "en").spotsTaken).toBe(0);
  });

  it("host name is null when the host is hidden from this viewer", () => {
    const hidden = fromPublicPlan({ ...pub, host_first_name: null }, "en");
    expect(hidden.host.name).toBeNull();
  });
});

describe("fromPlanDetail", () => {
  const detail = {
    plan: {
      id: pub.id,
      title: "Sunday cricket",
      audience: "women_only",
      area_name: null,
      starts_at: pub.starts_at,
      ends_at: null,
      cost_per_person_pkr: 0,
      cost_note: "Split the ball",
      capacity: 6,
      spots_taken: 6,
      status: "full",
      join_mode: "open",
      skill_level: "beginner",
      description: "  Bring water  ",
    },
    host: { first_name: "Sana", last_initial: "K", is_verified_host: true },
  } as unknown as PlanDetail;

  it("maps the row, the host and the reference names", () => {
    const view = fromPlanDetail(detail, {
      category: "Sports",
      categorySlug: "sports",
      city: "Lahore",
    });
    expect(view).toMatchObject({
      categoryName: "Sports",
      categorySlug: "sports",
      cityName: "Lahore",
      areaName: null,
      status: "full",
      joinMode: "open",
      skillLevel: "beginner",
      costNote: "Split the ball",
      host: { name: "Sana K.", verified: true },
    });
    expect(view.description).toBe("  Bring water  ");
  });

  it("a blank description is no description", () => {
    const blank = {
      ...detail,
      plan: { ...detail.plan, description: "   " },
    } as unknown as PlanDetail;
    expect(
      fromPlanDetail(blank, { category: "", categorySlug: "", city: "" }).description,
    ).toBeNull();
  });
});

describe("helpers", () => {
  it("spotsLeft never goes below zero", () => {
    expect(spotsLeft({ capacity: 5, spotsTaken: 2 })).toBe(3);
    expect(spotsLeft({ capacity: 5, spotsTaken: 7 })).toBe(0);
  });

  it("safeMapsUrl only lets https links through", () => {
    expect(safeMapsUrl("https://maps.google.com/?q=33.7,73.0")).toBe(
      "https://maps.google.com/?q=33.7,73.0",
    );
    expect(safeMapsUrl("http://maps.example.com")).toBeNull();
    expect(safeMapsUrl("javascript:alert(1)")).toBeNull();
    expect(safeMapsUrl("not a url")).toBeNull();
    expect(safeMapsUrl(null)).toBeNull();
    expect(safeMapsUrl("")).toBeNull();
  });

  it("displayName: first name plus initial, or nothing", () => {
    expect(displayName({ first_name: "Maryam", last_initial: "K" })).toBe("Maryam K.");
    expect(displayName({ first_name: " Ali ", last_initial: null })).toBe("Ali");
    expect(displayName({ first_name: null, last_initial: "K" })).toBeNull();
    expect(displayName(null)).toBeNull();
  });

  it("toCardAudience: mixed plans are 'open to all'", () => {
    expect(toCardAudience("mixed")).toBe("open");
    expect(toCardAudience("women_only")).toBe("women_only");
    expect(toCardAudience("men_only")).toBe("men_only");
    expect(toCardAudience("family")).toBe("family");
  });
});

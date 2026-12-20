import { describe, expect, it } from "vitest";
import { canHostAudienceFor, validatePlanForHost } from "./host-plan";

const NOW = new Date("2026-12-20T08:00:00Z");
const base = {
  categoryId: "5f1c1f6e-0000-4000-8000-000000000001",
  cityId: "5f1c1f6e-0000-4000-8000-000000000002",
  title: "Sunday cricket at the park",
  description: "",
  skillLevel: "any",
  startsAt: "2026-12-26T05:00:00.000Z",
  isMultiDay: false,
  endsAt: null,
  areaName: "DHA Phase 5",
  meetingPoint: "Gate 2",
  mapsUrl: "",
  capacity: 8,
  costPerPersonPkr: 0,
  costNote: "",
  joinMode: "approval",
};
const rules = (hostGender: "male" | "female" | null, categorySlug: string | null = null) => ({
  now: NOW,
  hostGender,
  categorySlug,
});

describe("canHostAudienceFor", () => {
  it("follows the host's gender when it is known", () => {
    expect(canHostAudienceFor("women_only", "female")).toBe(true);
    expect(canHostAudienceFor("men_only", "female")).toBe(false);
    expect(canHostAudienceFor("men_only", "male")).toBe(true);
    expect(canHostAudienceFor("family", "male")).toBe(true);
  });
  it("allows only family when the gender is hidden", () => {
    expect(canHostAudienceFor("family", null)).toBe(true);
    expect(canHostAudienceFor("women_only", null)).toBe(false);
    expect(canHostAudienceFor("men_only", null)).toBe(false);
  });
});

describe("validatePlanForHost", () => {
  it("is the normal publish check when the gender is known", () => {
    expect(validatePlanForHost({ ...base, audience: "women_only" }, rules("female")).ok).toBe(true);
    const bad = validatePlanForHost({ ...base, audience: "men_only" }, rules("female"));
    expect(bad).toEqual({ ok: false, errors: { audience: "audience_not_allowed" } });
  });

  it("accepts a family plan for a host whose gender is hidden", () => {
    const result = validatePlanForHost({ ...base, audience: "family" }, rules(null));
    expect(result.ok).toBe(true);
  });

  it("refuses other audiences for a hidden host, without saying which gender she is", () => {
    for (const audience of ["women_only", "men_only"]) {
      expect(validatePlanForHost({ ...base, audience }, rules(null))).toEqual({
        ok: false,
        errors: { audience: "audience_not_allowed" },
      });
    }
  });

  it("still reports the other errors next to the audience one", () => {
    const result = validatePlanForHost({ ...base, title: "", audience: "women_only" }, rules(null));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.title).toBeDefined();
      expect(result.errors.audience).toBe("audience_not_allowed");
    }
  });

  it("keeps the audience-required error when no audience is chosen", () => {
    const result = validatePlanForHost({ ...base, audience: null }, rules(null));
    expect(result).toEqual({ ok: false, errors: { audience: "audience_required" } });
  });

  it("a women's circle cannot be judged for a hidden host", () => {
    const result = validatePlanForHost(
      { ...base, audience: "women_only" },
      rules(null, "womens-circles"),
    );
    expect(result.ok).toBe(false);
  });
});

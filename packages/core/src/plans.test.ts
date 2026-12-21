import { describe, expect, it } from "vitest";
import {
  PLAN_CAPACITY_MAX,
  PLAN_CAPACITY_MIN,
  PLAN_COST_MAX,
  PLAN_ERROR_CODES,
  PLAN_STEPS,
  PLAN_STEP_FIELDS,
  WOMENS_CIRCLES_SLUG,
  canHostAudience,
  firstStepWithErrors,
  hostableAudiences,
  isAudienceLocked,
  isEditableStatus,
  isPlanErrorCode,
  karachiDay,
  perPersonCost,
  requiredAudienceForCategory,
  stepOfField,
  type PlanErrors,
} from "./plans";
import {
  validatePlan,
  validatePlanStep,
  type ExistingPlan,
  type PlanRuleContext,
} from "./plans-validation";

const NOW = Date.parse("2026-12-12T08:00:00.000Z"); // 13:00 in Karachi
const CATEGORY = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const CITY = "11111111-1111-4111-8111-111111111111";

const ctx = (over: Partial<PlanRuleContext> = {}): PlanRuleContext => ({
  now: NOW,
  hostGender: "male",
  categorySlug: "sports",
  ...over,
});

/** A plan that passes every rule for a male host. */
const valid = (over: Record<string, unknown> = {}) => ({
  categoryId: CATEGORY,
  cityId: CITY,
  title: "Sunday cricket in F-9",
  description: "Bring your own bat.",
  skillLevel: "any",
  startsAt: "2026-12-20T13:00:00.000Z",
  isMultiDay: false,
  endsAt: null,
  areaName: "F-9 Park",
  meetingPoint: "Main gate, next to the tea stall",
  mapsUrl: "https://maps.google.com/?q=33.7,73.0",
  capacity: 10,
  costPerPersonPkr: 500,
  costNote: "Ground fee",
  joinMode: "approval",
  audience: "family",
  ...over,
});

function errorsOf(
  input: unknown,
  context = ctx(),
  mode: "draft" | "publish" = "publish",
): PlanErrors {
  const result = validatePlan(input, context, mode);
  return result.ok ? {} : result.errors;
}

describe("validatePlan: a valid plan", () => {
  it("passes and is normalised", () => {
    const result = validatePlan(
      valid({
        title: "  Sunday   cricket  ",
        description: "   ",
        costNote: "",
        startsAt: "2026-12-20T18:00:00+05:00",
      }),
      ctx(),
      "publish",
    );
    expect(result).toEqual({
      ok: true,
      data: expect.objectContaining({
        title: "Sunday cricket",
        description: null,
        costNote: null,
        startsAt: "2026-12-20T13:00:00.000Z",
        endsAt: null,
        isMultiDay: false,
      }),
    });
  });

  it("only returns known fields (nothing like host_id or status can slip through)", () => {
    const result = validatePlan(
      valid({ hostId: "x", host_id: "y", status: "published", spotsTaken: 3 }),
      ctx(),
      "publish",
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.keys(result.data)).not.toContain("status");
      expect(Object.keys(result.data)).not.toContain("host_id");
      expect(Object.keys(result.data)).not.toContain("hostId");
    }
  });

  it("treats a missing or odd input as every field being wrong, never as a crash", () => {
    for (const input of [undefined, null, "plan", 42, []]) {
      const result = validatePlan(input, ctx(), "publish");
      expect(result.ok).toBe(false);
    }
    expect(errorsOf({}).title).toBe("title_required");
  });
});

describe("title", () => {
  it("is required, 3 to 80 characters after trimming", () => {
    expect(errorsOf(valid({ title: "" })).title).toBe("title_required");
    expect(errorsOf(valid({ title: "   " })).title).toBe("title_required");
    expect(errorsOf(valid({ title: undefined })).title).toBe("title_required");
    expect(errorsOf(valid({ title: "ab" })).title).toBe("title_too_short");
    expect(errorsOf(valid({ title: "abc" })).title).toBeUndefined();
    expect(errorsOf(valid({ title: "x".repeat(80) })).title).toBeUndefined();
    expect(errorsOf(valid({ title: "x".repeat(81) })).title).toBe("title_too_long");
  });
});

describe("category and city", () => {
  it("need real ids", () => {
    expect(errorsOf(valid({ categoryId: "" })).categoryId).toBe("category_required");
    expect(errorsOf(valid({ cityId: "lahore" })).cityId).toBe("city_required");
    expect(errorsOf(valid({ categoryId: undefined })).categoryId).toBe("category_required");
  });
});

describe("start time", () => {
  it("must be in the future", () => {
    expect(errorsOf(valid({ startsAt: new Date(NOW - 1000).toISOString() })).startsAt).toBe(
      "starts_in_past",
    );
    expect(errorsOf(valid({ startsAt: new Date(NOW).toISOString() })).startsAt).toBe(
      "starts_in_past",
    );
    expect(
      errorsOf(valid({ startsAt: new Date(NOW + 60_000).toISOString() })).startsAt,
    ).toBeUndefined();
  });

  it("accepts a Date as 'now' too", () => {
    const result = errorsOf(
      valid({ startsAt: "2026-12-12T07:00:00.000Z" }),
      ctx({ now: new Date(NOW) }),
    );
    expect(result.startsAt).toBe("starts_in_past");
  });

  it("is required and must be a real date and time", () => {
    expect(errorsOf(valid({ startsAt: null })).startsAt).toBe("starts_required");
    expect(errorsOf(valid({ startsAt: "" })).startsAt).toBe("starts_required");
    expect(errorsOf(valid({ startsAt: "next friday" })).startsAt).toBe("starts_invalid");
    expect(errorsOf(valid({ startsAt: "2026-13-45T10:00" })).startsAt).toBe("starts_invalid");
    expect(errorsOf(valid({ startsAt: 12345 })).startsAt).toBe("starts_required");
  });

  it("an unchanged start of a published plan that already began is left alone, like the database", () => {
    const existing: ExistingPlan = {
      status: "published",
      audience: "family",
      startsAt: "2026-12-12T07:00:00.000Z",
      spotsTaken: 0,
    };
    const input = valid({ startsAt: "2026-12-12T07:00:00.000Z" });
    expect(errorsOf(input, ctx({ existing })).startsAt).toBeUndefined();
    // Moving it to another time in the past is not allowed.
    expect(
      errorsOf(valid({ startsAt: "2026-12-12T06:00:00.000Z" }), ctx({ existing })).startsAt,
    ).toBe("starts_in_past");
  });

  it("a draft must always move to the future before it can go live", () => {
    const existing: ExistingPlan = {
      status: "draft",
      audience: "family",
      startsAt: "2026-12-12T07:00:00.000Z",
      spotsTaken: 0,
    };
    expect(
      errorsOf(valid({ startsAt: "2026-12-12T07:00:00.000Z" }), ctx({ existing })).startsAt,
    ).toBe("starts_in_past");
  });
});

describe("multi-day and end time", () => {
  it("a multi-day plan needs an end", () => {
    expect(errorsOf(valid({ isMultiDay: true, endsAt: null })).endsAt).toBe("ends_required");
    expect(errorsOf(valid({ isMultiDay: true, endsAt: "" })).endsAt).toBe("ends_required");
    expect(errorsOf(valid({ isMultiDay: true })).endsAt).toBe("ends_required");
  });

  it("the end must be after the start", () => {
    const start = "2026-12-20T13:00:00.000Z";
    expect(errorsOf(valid({ startsAt: start, endsAt: start })).endsAt).toBe("ends_before_start");
    expect(errorsOf(valid({ startsAt: start, endsAt: "2026-12-20T12:00:00.000Z" })).endsAt).toBe(
      "ends_before_start",
    );
    expect(
      errorsOf(valid({ startsAt: start, endsAt: "2026-12-20T16:00:00.000Z" })).endsAt,
    ).toBeUndefined();
  });

  it("a multi-day plan must end on a later Karachi day", () => {
    const start = "2026-12-20T13:00:00.000Z"; // 18:00 on the 20th in Karachi
    // 20:00Z = 01:00 on the 21st in Karachi: a later day, so fine.
    expect(
      errorsOf(valid({ startsAt: start, isMultiDay: true, endsAt: "2026-12-20T20:00:00.000Z" }))
        .endsAt,
    ).toBeUndefined();
    // 17:00Z = 22:00 on the 20th in Karachi: same day.
    expect(
      errorsOf(valid({ startsAt: start, isMultiDay: true, endsAt: "2026-12-20T17:00:00.000Z" }))
        .endsAt,
    ).toBe("ends_not_multi_day");
    expect(
      errorsOf(valid({ startsAt: start, isMultiDay: true, endsAt: "2026-12-22T09:00:00.000Z" }))
        .endsAt,
    ).toBeUndefined();
  });

  it("a single-day plan may end after midnight (night plans)", () => {
    expect(
      errorsOf(valid({ startsAt: "2026-12-20T13:00:00.000Z", endsAt: "2026-12-20T21:30:00.000Z" }))
        .endsAt,
    ).toBeUndefined();
  });

  it("an end that isn't a date is invalid", () => {
    expect(errorsOf(valid({ endsAt: "soon" })).endsAt).toBe("ends_invalid");
    expect(errorsOf(valid({ endsAt: 5 })).endsAt).toBe("ends_invalid");
  });

  it("a stray end date on a single-day plan is kept, normalised", () => {
    const result = validatePlan(valid({ endsAt: "2026-12-20T20:00:00+05:00" }), ctx(), "publish");
    expect(result.ok && result.data.endsAt).toBe("2026-12-20T15:00:00.000Z");
  });
});

describe("capacity", () => {
  it(`is a whole number from ${PLAN_CAPACITY_MIN} to ${PLAN_CAPACITY_MAX}`, () => {
    expect(errorsOf(valid({ capacity: 1 })).capacity).toBe("capacity_too_small");
    expect(errorsOf(valid({ capacity: 0 })).capacity).toBe("capacity_too_small");
    expect(errorsOf(valid({ capacity: PLAN_CAPACITY_MIN })).capacity).toBeUndefined();
    expect(errorsOf(valid({ capacity: PLAN_CAPACITY_MAX })).capacity).toBeUndefined();
    expect(errorsOf(valid({ capacity: PLAN_CAPACITY_MAX + 1 })).capacity).toBe(
      "capacity_too_large",
    );
    expect(errorsOf(valid({ capacity: 8.5 })).capacity).toBe("capacity_invalid");
    expect(errorsOf(valid({ capacity: null })).capacity).toBe("capacity_invalid");
    expect(errorsOf(valid({ capacity: "10" })).capacity).toBe("capacity_invalid");
  });

  it("cannot drop below the spots already held when editing", () => {
    const existing: ExistingPlan = {
      status: "published",
      audience: "family",
      startsAt: "2026-12-20T13:00:00.000Z",
      spotsTaken: 6,
    };
    expect(errorsOf(valid({ capacity: 5 }), ctx({ existing })).capacity).toBe(
      "capacity_below_taken",
    );
    expect(errorsOf(valid({ capacity: 6 }), ctx({ existing })).capacity).toBeUndefined();
  });
});

describe("cost", () => {
  it("is whole PKR, zero or more", () => {
    expect(errorsOf(valid({ costPerPersonPkr: 0 })).costPerPersonPkr).toBeUndefined();
    expect(errorsOf(valid({ costPerPersonPkr: -1 })).costPerPersonPkr).toBe("cost_negative");
    expect(errorsOf(valid({ costPerPersonPkr: 99.5 })).costPerPersonPkr).toBe("cost_invalid");
    expect(errorsOf(valid({ costPerPersonPkr: null })).costPerPersonPkr).toBe("cost_invalid");
    expect(errorsOf(valid({ costPerPersonPkr: PLAN_COST_MAX })).costPerPersonPkr).toBeUndefined();
    expect(errorsOf(valid({ costPerPersonPkr: PLAN_COST_MAX + 1 })).costPerPersonPkr).toBe(
      "cost_too_large",
    );
  });

  it("splits a total across the spots, rounding up", () => {
    expect(perPersonCost(12000, 10)).toBe(1200);
    expect(perPersonCost(1000, 3)).toBe(334);
    expect(perPersonCost(0, 10)).toBe(0);
    expect(perPersonCost(null, 10)).toBe(0);
    expect(perPersonCost(undefined, 10)).toBe(0);
    expect(perPersonCost(-5, 10)).toBe(0);
    expect(perPersonCost(1000, null)).toBe(0);
    expect(perPersonCost(1000, 0)).toBe(0);
    expect(perPersonCost(1000, 2.5)).toBe(0);
  });
});

describe("free text", () => {
  it("description, note, area and meeting point have length limits", () => {
    expect(errorsOf(valid({ description: "x".repeat(2001) })).description).toBe(
      "description_too_long",
    );
    expect(errorsOf(valid({ description: "x".repeat(2000) })).description).toBeUndefined();
    expect(errorsOf(valid({ costNote: "x".repeat(201) })).costNote).toBe("cost_note_too_long");
    expect(errorsOf(valid({ areaName: "x".repeat(101) })).areaName).toBe("area_too_long");
    expect(errorsOf(valid({ meetingPoint: "x".repeat(501) })).meetingPoint).toBe(
      "meeting_point_too_long",
    );
  });

  it("a wrong type never leaks a raw validation message", () => {
    const errors = errorsOf(valid({ description: 7, costNote: {}, areaName: [], meetingPoint: 1 }));
    for (const code of Object.values(errors)) expect(isPlanErrorCode(code)).toBe(true);
    expect(errors.description).toBe("description_too_long");
  });

  it("area and meeting point are needed to publish but not to save a draft", () => {
    const blank = valid({ areaName: "", meetingPoint: "  " });
    expect(errorsOf(blank, ctx(), "publish")).toEqual({
      areaName: "area_required",
      meetingPoint: "meeting_point_required",
    });
    expect(errorsOf(blank, ctx(), "draft")).toEqual({});
  });
});

describe("maps link", () => {
  it("is optional and must be https", () => {
    expect(errorsOf(valid({ mapsUrl: "" })).mapsUrl).toBeUndefined();
    expect(errorsOf(valid({ mapsUrl: null })).mapsUrl).toBeUndefined();
    expect(errorsOf(valid({ mapsUrl: "http://maps.google.com/?q=1" })).mapsUrl).toBe(
      "maps_url_invalid",
    );
    expect(errorsOf(valid({ mapsUrl: "javascript:alert(1)" })).mapsUrl).toBe("maps_url_invalid");
    expect(errorsOf(valid({ mapsUrl: "not a url" })).mapsUrl).toBe("maps_url_invalid");
    expect(errorsOf(valid({ mapsUrl: "https://maps.google.com/?q=1" })).mapsUrl).toBeUndefined();
    expect(errorsOf(valid({ mapsUrl: `https://a.example/${"x".repeat(2050)}` })).mapsUrl).toBe(
      "maps_url_too_long",
    );
  });
});

describe("join mode and skill level", () => {
  it("are one of the known values", () => {
    expect(errorsOf(valid({ joinMode: "anyone" })).joinMode).toBe("join_mode_required");
    expect(errorsOf(valid({ joinMode: "open" })).joinMode).toBeUndefined();
    expect(errorsOf(valid({ skillLevel: "expert" })).skillLevel).toBe("skill_required");
    expect(errorsOf(valid({ skillLevel: "advanced" })).skillLevel).toBeUndefined();
  });
});

describe("audience: who can host what", () => {
  it("women_only only by women, men_only only by men, family by everyone", () => {
    expect(canHostAudience("women_only", "female")).toBe(true);
    expect(canHostAudience("women_only", "male")).toBe(false);
    expect(canHostAudience("men_only", "male")).toBe(true);
    expect(canHostAudience("men_only", "female")).toBe(false);
    expect(canHostAudience("family", "male")).toBe(true);
    expect(canHostAudience("family", "female")).toBe(true);
  });

  it("nobody without a gender can host", () => {
    expect(canHostAudience("family", null)).toBe(false);
    expect(canHostAudience("women_only", undefined)).toBe(false);
    expect(hostableAudiences(null)).toEqual([]);
  });

  it("lists what each gender may choose, in display order", () => {
    expect(hostableAudiences("female")).toEqual(["women_only", "family"]);
    expect(hostableAudiences("male")).toEqual(["men_only", "family"]);
  });

  it("validation rejects an audience the host may not use", () => {
    expect(errorsOf(valid({ audience: "women_only" }), ctx({ hostGender: "male" })).audience).toBe(
      "audience_not_allowed",
    );
    expect(errorsOf(valid({ audience: "men_only" }), ctx({ hostGender: "female" })).audience).toBe(
      "audience_not_allowed",
    );
    expect(
      errorsOf(valid({ audience: "women_only" }), ctx({ hostGender: "female" })).audience,
    ).toBeUndefined();
    expect(
      errorsOf(valid({ audience: "family" }), ctx({ hostGender: "female" })).audience,
    ).toBeUndefined();
    expect(errorsOf(valid({ audience: "family" }), ctx({ hostGender: null })).audience).toBe(
      "audience_not_allowed",
    );
  });

  it("'mixed' and unknown audiences are not selectable", () => {
    expect(errorsOf(valid({ audience: "mixed" })).audience).toBe("audience_required");
    expect(errorsOf(valid({ audience: undefined })).audience).toBe("audience_required");
  });
});

describe("Women's circles", () => {
  it("forces women_only", () => {
    expect(requiredAudienceForCategory(WOMENS_CIRCLES_SLUG)).toBe("women_only");
    expect(requiredAudienceForCategory("sports")).toBeNull();
    expect(requiredAudienceForCategory(null)).toBeNull();
    expect(requiredAudienceForCategory(undefined)).toBeNull();
  });

  const circles = (over: Partial<PlanRuleContext> = {}) =>
    ctx({ categorySlug: WOMENS_CIRCLES_SLUG, hostGender: "female", ...over });

  it("a woman must choose women_only for it", () => {
    expect(errorsOf(valid({ audience: "family" }), circles()).audience).toBe(
      "audience_must_be_women_only",
    );
    expect(errorsOf(valid({ audience: "women_only" }), circles())).toEqual({});
  });

  it("a man cannot host one at all", () => {
    expect(errorsOf(valid({ audience: "women_only" }), circles({ hostGender: "male" }))).toEqual({
      categoryId: "category_women_only_host",
      audience: "audience_not_allowed",
    });
  });
});

describe("audience is locked after publishing", () => {
  const published: ExistingPlan = {
    status: "published",
    audience: "family",
    startsAt: "2026-12-20T13:00:00.000Z",
    spotsTaken: 0,
  };

  it("changing it on a published or full plan is rejected", () => {
    expect(errorsOf(valid({ audience: "men_only" }), ctx({ existing: published })).audience).toBe(
      "audience_locked",
    );
    expect(
      errorsOf(valid({ audience: "men_only" }), ctx({ existing: { ...published, status: "full" } }))
        .audience,
    ).toBe("audience_locked");
  });

  it("keeping it is fine, and a draft may still change it", () => {
    expect(
      errorsOf(valid({ audience: "family" }), ctx({ existing: published })).audience,
    ).toBeUndefined();
    expect(
      errorsOf(
        valid({ audience: "men_only" }),
        ctx({ existing: { ...published, status: "draft" } }),
      ).audience,
    ).toBeUndefined();
  });

  it("isAudienceLocked follows the plan status", () => {
    expect(isAudienceLocked("draft")).toBe(false);
    expect(isAudienceLocked("published")).toBe(true);
    expect(isAudienceLocked("full")).toBe(true);
    expect(isAudienceLocked(null)).toBe(false);
    expect(isAudienceLocked(undefined)).toBe(false);
  });
});

describe("draft mode needs only what the database requires", () => {
  it("saves a bare-bones draft", () => {
    const result = validatePlan(
      valid({
        description: undefined,
        areaName: undefined,
        meetingPoint: undefined,
        mapsUrl: undefined,
        costNote: undefined,
        costPerPersonPkr: 0,
      }),
      ctx(),
      "draft",
    );
    expect(result.ok).toBe(true);
  });

  it("still enforces the database minimum and the safety rules", () => {
    const errors = errorsOf(
      valid({ title: "", audience: "women_only", capacity: 1 }),
      ctx({ hostGender: "male" }),
      "draft",
    );
    expect(errors).toEqual({
      title: "title_required",
      capacity: "capacity_too_small",
      audience: "audience_not_allowed",
    });
  });
});

describe("errors reach the right field and step", () => {
  it("collects one error per field, and field errors win over context errors", () => {
    const errors = errorsOf(
      valid({ startsAt: "garbage", title: "", capacity: 0, audience: "women_only" }),
      ctx({ hostGender: "male" }),
    );
    expect(errors.startsAt).toBe("starts_invalid");
    expect(errors.title).toBe("title_required");
    expect(errors.capacity).toBe("capacity_too_small");
    expect(errors.audience).toBe("audience_not_allowed");
  });

  it("maps every field to a step and finds the first one with an error", () => {
    expect(stepOfField("title")).toBe("what");
    expect(stepOfField("startsAt")).toBe("when");
    expect(stepOfField("capacity")).toBe("spots");
    expect(stepOfField("audience")).toBe("audience");
    expect(stepOfField("nope" as never)).toBe("review");
    expect(firstStepWithErrors({})).toBeNull();
    expect(
      firstStepWithErrors({ audience: "audience_required", capacity: "capacity_invalid" }),
    ).toBe("spots");
    expect(firstStepWithErrors({ capacity: "capacity_invalid", title: "title_required" })).toBe(
      "what",
    );
    for (const step of PLAN_STEPS) {
      for (const field of PLAN_STEP_FIELDS[step]) expect(stepOfField(field)).toBe(step);
    }
  });

  it("validatePlanStep reports only the fields of that step", () => {
    const input = valid({ title: "", capacity: 0 });
    expect(validatePlanStep(input, ctx(), "what")).toEqual({ title: "title_required" });
    expect(validatePlanStep(input, ctx(), "spots")).toEqual({ capacity: "capacity_too_small" });
    expect(validatePlanStep(input, ctx(), "when")).toEqual({});
    expect(validatePlanStep(valid(), ctx(), "review")).toEqual({});
    // draft mode relaxes the place fields
    expect(validatePlanStep(valid({ areaName: "" }), ctx(), "when", "draft")).toEqual({});
    expect(validatePlanStep(valid({ areaName: "" }), ctx(), "when")).toEqual({
      areaName: "area_required",
    });
  });

  it("every error code is unique and recognised", () => {
    expect(new Set(PLAN_ERROR_CODES).size).toBe(PLAN_ERROR_CODES.length);
    expect(isPlanErrorCode("title_required")).toBe(true);
    expect(isPlanErrorCode("Invalid input")).toBe(false);
    expect(isPlanErrorCode(undefined)).toBe(false);
  });
});

describe("helpers", () => {
  it("karachiDay uses the Pakistan calendar", () => {
    expect(karachiDay("2026-12-20T20:00:00.000Z")).toBe("2026-12-21");
    expect(karachiDay("2026-12-20T18:59:00.000Z")).toBe("2026-12-20");
    expect(karachiDay(Date.parse("2026-12-20T19:00:00.000Z"))).toBe("2026-12-21");
    expect(karachiDay(new Date("2026-12-20T00:00:00.000Z"))).toBe("2026-12-20");
  });

  it("isEditableStatus allows draft, published and full only", () => {
    expect(isEditableStatus("draft")).toBe(true);
    expect(isEditableStatus("published")).toBe(true);
    expect(isEditableStatus("full")).toBe(true);
    expect(isEditableStatus("cancelled")).toBe(false);
    expect(isEditableStatus("completed")).toBe(false);
  });
});

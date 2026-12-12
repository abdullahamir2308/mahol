import { validatePlan } from "@mahol/core";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_CAPACITY,
  emptyPlanValues,
  toRuleInput,
  valuesFromStored,
  type StoredPlanForForm,
} from "./form";

const CITY = "11111111-1111-4111-8111-111111111111";
const CATEGORY = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const NOW = Date.parse("2026-12-12T08:00:00.000Z");

describe("emptyPlanValues", () => {
  it("starts with the host's city, a sensible capacity and NO audience (it can't be changed later)", () => {
    const values = emptyPlanValues(CITY);
    expect(values.cityId).toBe(CITY);
    expect(values.capacity).toBe(DEFAULT_CAPACITY);
    expect(values.audience).toBeNull();
    expect(values.joinMode).toBe("approval");
    expect(values.isMultiDay).toBe(false);
  });
});

describe("toRuleInput", () => {
  it("turns the total cost into a per-person cost for the rules, rounding up", () => {
    expect(toRuleInput({ costTotal: 12000, capacity: 10 }).costPerPersonPkr).toBe(1200);
    expect(toRuleInput({ costTotal: 1000, capacity: 3 }).costPerPersonPkr).toBe(334);
    expect(toRuleInput({ costTotal: null, capacity: 3 }).costPerPersonPkr).toBe(0);
    expect(toRuleInput({ capacity: 3 }).costPerPersonPkr).toBe(0);
    expect(toRuleInput({ costTotal: 0, capacity: 3 }).costPerPersonPkr).toBe(0);
  });

  it("does not hide bad numbers: negative and non-numeric totals reach the rules as errors", () => {
    const run = (costTotal: unknown) =>
      validatePlan(
        toRuleInput({
          ...emptyPlanValues(CITY),
          categoryId: CATEGORY,
          title: "Sunday cricket",
          startsAt: "2026-12-20T13:00:00.000Z",
          areaName: "F-9",
          meetingPoint: "Gate",
          audience: "family",
          costTotal,
        }),
        { now: NOW, hostGender: "male", categorySlug: "sports" },
        "publish",
      );
    expect(run(-5)).toEqual({ ok: false, errors: { costPerPersonPkr: "cost_negative" } });
    expect(run("lots")).toEqual({ ok: false, errors: { costPerPersonPkr: "cost_invalid" } });
    expect(run(Number.POSITIVE_INFINITY)).toEqual({
      ok: false,
      errors: { costPerPersonPkr: "cost_invalid" },
    });
    expect(run(8000).ok).toBe(true);
  });

  it("drops the total from what the rules see", () => {
    expect(toRuleInput({ costTotal: 100, capacity: 2, title: "x" })).not.toHaveProperty(
      "costTotal",
    );
  });

  it("a total with no valid capacity is free until the capacity is fixed", () => {
    expect(toRuleInput({ costTotal: 1000, capacity: null }).costPerPersonPkr).toBe(0);
    expect(toRuleInput({ costTotal: 1000, capacity: "ten" }).costPerPersonPkr).toBe(0);
  });
});

describe("valuesFromStored", () => {
  const stored: StoredPlanForForm = {
    id: "p1",
    status: "published",
    category_id: CATEGORY,
    city_id: CITY,
    title: "Sunday cricket",
    description: null,
    skill_level: "beginner",
    starts_at: "2026-12-20T13:00:00.000Z",
    ends_at: null,
    is_multi_day: false,
    area_name: "F-9",
    capacity: 10,
    cost_per_person_pkr: 500,
    cost_note: null,
    join_mode: "open",
    audience: "women_only",
    spots_taken: 3,
    meeting_point_text: "Gate 2",
    maps_url: null,
  };

  it("fills the form from a stored plan, turning empty columns into empty text", () => {
    const values = valuesFromStored(stored);
    expect(values).toMatchObject({
      categoryId: CATEGORY,
      title: "Sunday cricket",
      description: "",
      skillLevel: "beginner",
      areaName: "F-9",
      meetingPoint: "Gate 2",
      mapsUrl: "",
      costNote: "",
      joinMode: "open",
      audience: "women_only",
      capacity: 10,
    });
  });

  it("shows the total the per-person price came from, so saving without changes keeps the price", () => {
    const values = valuesFromStored(stored);
    expect(values.costTotal).toBe(5000);
    expect(toRuleInput({ ...values }).costPerPersonPkr).toBe(500);
    expect(valuesFromStored({ ...stored, cost_per_person_pkr: 0 }).costTotal).toBeNull();
  });

  it("opens a 'mixed' plan with no audience chosen (the audience is not selectable yet)", () => {
    expect(valuesFromStored({ ...stored, audience: "mixed" }).audience).toBeNull();
  });
});

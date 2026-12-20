import { describe, expect, it } from "vitest";
import {
  CREW_NAME_MAX,
  createCrewInputSchema,
  crewIdInputSchema,
  crewPlanPrefill,
  type CrewSourcePlan,
} from "./crews";
import { PLAN_TITLE_MAX } from "./plans";

const PLAN = "11111111-1111-4111-8111-111111111111";
const CREW = { name: "Friday futsal", categoryId: "cat-1", cityId: "city-1" };
const SOURCE: CrewSourcePlan = {
  categoryId: "cat-1",
  cityId: "city-1",
  title: "Futsal at the arena",
  description: "Bring water",
  areaName: "Hayatabad",
  capacity: 10,
  costPerPersonPkr: 300,
  skillLevel: "casual",
  joinMode: "open",
  audience: "family",
};

describe("createCrewInputSchema", () => {
  it("treats a missing or blank name as 'use the plan title'", () => {
    expect(createCrewInputSchema.parse({ planId: PLAN }).name).toBeNull();
    expect(createCrewInputSchema.parse({ planId: PLAN, name: "   " }).name).toBeNull();
    expect(createCrewInputSchema.parse({ planId: PLAN, name: null }).name).toBeNull();
  });
  it("tidies spaces in the name", () => {
    expect(createCrewInputSchema.parse({ planId: PLAN, name: "  Friday   futsal " }).name).toBe(
      "Friday futsal",
    );
  });
  it("keeps names up to 60 characters", () => {
    expect(
      createCrewInputSchema.safeParse({ planId: PLAN, name: "a".repeat(CREW_NAME_MAX) }).success,
    ).toBe(true);
    expect(
      createCrewInputSchema.safeParse({ planId: PLAN, name: "a".repeat(CREW_NAME_MAX + 1) })
        .success,
    ).toBe(false);
  });
  it("needs a plan id", () => {
    expect(createCrewInputSchema.safeParse({ name: "x" }).success).toBe(false);
    expect(createCrewInputSchema.safeParse({ planId: "no" }).success).toBe(false);
    expect(crewIdInputSchema.safeParse({ crewId: PLAN }).success).toBe(true);
    expect(crewIdInputSchema.safeParse({ crewId: "no" }).success).toBe(false);
  });
});

describe("crewPlanPrefill", () => {
  it("starts the next plan like the last one, titled with the crew's name", () => {
    expect(crewPlanPrefill(CREW, SOURCE)).toEqual({
      categoryId: "cat-1",
      cityId: "city-1",
      title: "Friday futsal",
      description: "Bring water",
      areaName: "Hayatabad",
      capacity: 10,
      costTotal: 3000,
      skillLevel: "casual",
      joinMode: "open",
      audience: "family",
    });
  });
  it("never carries a date or a meeting point", () => {
    const keys = Object.keys(crewPlanPrefill(CREW, SOURCE));
    expect(keys).not.toContain("startsAt");
    expect(keys).not.toContain("meetingPoint");
    expect(keys).not.toContain("mapsUrl");
  });
  it("has no cost when the last plan was free, and fills blanks for missing text", () => {
    const free = crewPlanPrefill(CREW, {
      ...SOURCE,
      costPerPersonPkr: 0,
      description: null,
      areaName: null,
    });
    expect(free.costTotal).toBeNull();
    expect(free.description).toBe("");
    expect(free.areaName).toBe("");
  });
  it("leaves the audience open to a choice for old mixed plans", () => {
    expect(crewPlanPrefill(CREW, { ...SOURCE, audience: "mixed" }).audience).toBeNull();
  });
  it("falls back to the last plan's title, then to defaults when the source is gone", () => {
    expect(crewPlanPrefill({ ...CREW, name: "  " }, SOURCE).title).toBe("Futsal at the arena");
    const bare = crewPlanPrefill(CREW, null);
    expect(bare).toMatchObject({
      categoryId: "cat-1",
      cityId: "city-1",
      title: "Friday futsal",
      capacity: 8,
      costTotal: null,
      audience: null,
    });
  });
  it("keeps the title within the plan title limit", () => {
    const long = crewPlanPrefill({ ...CREW, name: "x".repeat(200) }, null);
    expect(long.title).toHaveLength(PLAN_TITLE_MAX);
  });
});

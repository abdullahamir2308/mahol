import { describe, expect, it } from "vitest";
import {
  AFTER_WINDOW_DAYS,
  attendanceInputSchema,
  canMarkAttendance,
  canRate,
  confirmInputSchema,
  confirmWindow,
  followInputSchema,
  ownReliabilityScore,
  parseReliabilityBand,
  planPhase,
  ratingInputSchema,
  RATING_COMMENT_MAX,
} from "./after";

const PLAN = "11111111-1111-4111-8111-111111111111";
const A = "22222222-2222-4222-8222-222222222222";
const B = "33333333-3333-4333-8333-333333333333";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = "2026-12-20T10:00:00.000Z";
const at = (offsetMs: number) => new Date(Date.parse(START) + offsetMs);

describe("confirmWindow", () => {
  it("is closed until 24 hours before the start", () => {
    expect(confirmWindow(START, at(-25 * HOUR))).toBe("too_early");
    expect(confirmWindow(START, at(-24 * HOUR - 1))).toBe("too_early");
  });
  it("opens 24 hours before and closes at the start", () => {
    expect(confirmWindow(START, at(-24 * HOUR))).toBe("open");
    expect(confirmWindow(START, at(-1))).toBe("open");
    expect(confirmWindow(START, at(0))).toBe("started");
    expect(confirmWindow(START, at(HOUR))).toBe("started");
  });
  it("accepts a timestamp in milliseconds", () => {
    expect(confirmWindow(START, Date.parse(START) - HOUR)).toBe("open");
  });
});

describe("planPhase with an end time", () => {
  const plan = { startsAt: START, endsAt: "2026-12-20T12:00:00.000Z" };
  it("walks through the day", () => {
    expect(planPhase(plan, at(-1))).toBe("upcoming");
    expect(planPhase(plan, at(0))).toBe("in_progress");
    expect(planPhase(plan, at(2 * HOUR - 1))).toBe("in_progress");
    expect(planPhase(plan, at(2 * HOUR))).toBe("ended");
  });
  it("closes 14 days after the end", () => {
    const end = Date.parse(plan.endsAt);
    expect(planPhase(plan, end + AFTER_WINDOW_DAYS * DAY)).toBe("ended");
    expect(planPhase(plan, end + AFTER_WINDOW_DAYS * DAY + 1)).toBe("closed");
  });
});

describe("planPhase without an end time", () => {
  const plan = { startsAt: START, endsAt: null };
  it("counts the plan as running for four hours, like My plans does", () => {
    expect(planPhase(plan, at(HOUR))).toBe("in_progress");
    expect(planPhase(plan, at(4 * HOUR - 1))).toBe("in_progress");
    expect(planPhase(plan, at(4 * HOUR))).toBe("ended");
  });
  it("closes 14 days after the start (the database counts from the start when no end is set)", () => {
    expect(planPhase(plan, at(AFTER_WINDOW_DAYS * DAY))).toBe("ended");
    expect(planPhase(plan, at(AFTER_WINDOW_DAYS * DAY + 1))).toBe("closed");
  });
});

describe("what is open when", () => {
  const plan = { startsAt: START, endsAt: "2026-12-20T12:00:00.000Z" };
  it("attendance opens at the start, ratings at the end", () => {
    expect(canMarkAttendance(plan, at(-1))).toBe(false);
    expect(canMarkAttendance(plan, at(0))).toBe(true);
    expect(canMarkAttendance(plan, at(3 * HOUR))).toBe(true);
    expect(canRate(plan, at(HOUR))).toBe(false);
    expect(canRate(plan, at(2 * HOUR))).toBe(true);
  });
  it("both shut after 14 days", () => {
    const late = Date.parse(plan.endsAt) + AFTER_WINDOW_DAYS * DAY + 1;
    expect(canMarkAttendance(plan, late)).toBe(false);
    expect(canRate(plan, late)).toBe(false);
  });
});

describe("reliability", () => {
  it("accepts only the three bands", () => {
    expect(parseReliabilityBand("new")).toBe("new");
    expect(parseReliabilityBand("reliable")).toBe("reliable");
    expect(parseReliabilityBand("very_reliable")).toBe("very_reliable");
  });
  it("shows no badge for anything else, including a made-up low band", () => {
    for (const value of [null, undefined, "", "unreliable", "low", 12, {}]) {
      expect(parseReliabilityBand(value)).toBeNull();
    }
  });
  it("reads the own score from a number or a numeric string", () => {
    expect(ownReliabilityScore(100)).toBe(100);
    expect(ownReliabilityScore("92.50")).toBe(93);
    expect(ownReliabilityScore(0)).toBe(0);
  });
  it("has no score before a counted plan, and ignores junk", () => {
    for (const value of [null, undefined, "", "abc", Number.NaN]) {
      expect(ownReliabilityScore(value)).toBeNull();
    }
  });
  it("keeps the score between 0 and 100", () => {
    expect(ownReliabilityScore(140)).toBe(100);
    expect(ownReliabilityScore(-3)).toBe(0);
  });
});

describe("ratingInputSchema", () => {
  it("takes a whole score from 1 to 5 and an optional comment", () => {
    expect(ratingInputSchema.parse({ planId: PLAN, score: 5 })).toEqual({
      planId: PLAN,
      score: 5,
      comment: null,
    });
    expect(
      ratingInputSchema.parse({ planId: PLAN, score: 3, comment: "  Great  group \n" }),
    ).toEqual({ planId: PLAN, score: 3, comment: "Great  group" });
  });
  it("turns an empty comment into null", () => {
    expect(ratingInputSchema.parse({ planId: PLAN, score: 4, comment: "   " }).comment).toBeNull();
    expect(ratingInputSchema.parse({ planId: PLAN, score: 4, comment: null }).comment).toBeNull();
  });
  it("refuses scores outside 1..5 and fractions", () => {
    for (const score of [0, 6, -1, 2.5, "3", null]) {
      expect(ratingInputSchema.safeParse({ planId: PLAN, score }).success).toBe(false);
    }
  });
  it("refuses a comment over the limit and a bad plan id", () => {
    expect(
      ratingInputSchema.safeParse({
        planId: PLAN,
        score: 4,
        comment: "x".repeat(RATING_COMMENT_MAX + 1),
      }).success,
    ).toBe(false);
    expect(
      ratingInputSchema.safeParse({
        planId: PLAN,
        score: 4,
        comment: "x".repeat(RATING_COMMENT_MAX),
      }).success,
    ).toBe(true);
    expect(ratingInputSchema.safeParse({ planId: "nope", score: 4 }).success).toBe(false);
  });
});

describe("attendanceInputSchema", () => {
  it("collects who came and who did not, without duplicates", () => {
    const parsed = attendanceInputSchema.parse({
      planId: PLAN,
      attendedIds: [A, A],
      noShowIds: [B],
    });
    expect(parsed).toEqual({ planId: PLAN, attendedIds: [A], noShowIds: [B] });
  });
  it("lets one list be empty", () => {
    expect(attendanceInputSchema.safeParse({ planId: PLAN, attendedIds: [A] }).success).toBe(true);
    expect(attendanceInputSchema.safeParse({ planId: PLAN, noShowIds: [B] }).success).toBe(true);
  });
  it("refuses an empty submission", () => {
    expect(attendanceInputSchema.safeParse({ planId: PLAN }).success).toBe(false);
    expect(
      attendanceInputSchema.safeParse({ planId: PLAN, attendedIds: [], noShowIds: [] }).success,
    ).toBe(false);
  });
  it("refuses someone marked both ways and ids that are not uuids", () => {
    expect(
      attendanceInputSchema.safeParse({ planId: PLAN, attendedIds: [A], noShowIds: [A] }).success,
    ).toBe(false);
    expect(attendanceInputSchema.safeParse({ planId: PLAN, attendedIds: ["x"] }).success).toBe(
      false,
    );
  });
  it("refuses more than 200 people", () => {
    const many = Array.from(
      { length: 201 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    expect(attendanceInputSchema.safeParse({ planId: PLAN, attendedIds: many }).success).toBe(
      false,
    );
  });
});

describe("small inputs", () => {
  it("confirm takes a plan id", () => {
    expect(confirmInputSchema.safeParse({ planId: PLAN }).success).toBe(true);
    expect(confirmInputSchema.safeParse({ planId: "x" }).success).toBe(false);
  });
  it("follow takes a person and a direction", () => {
    expect(followInputSchema.parse({ userId: A, follow: false })).toEqual({
      userId: A,
      follow: false,
    });
    expect(followInputSchema.safeParse({ userId: A }).success).toBe(false);
    expect(followInputSchema.safeParse({ userId: "x", follow: true }).success).toBe(false);
  });
});

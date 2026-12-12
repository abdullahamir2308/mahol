import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLAN_HOURS,
  bucketMyPlans,
  canLeave,
  isLateCancellation,
  isPastPlan,
  type MyPlanEntry,
  type TimedPlan,
} from "./plans-membership";

const NOW = Date.parse("2026-12-12T08:00:00.000Z");
const H = 60 * 60 * 1000;
const at = (hours: number) => new Date(NOW + hours * H).toISOString();

type P = TimedPlan & { id: string };
const plan = (id: string, startHours: number, over: Partial<P> = {}): P => ({
  id,
  status: "published",
  startsAt: at(startHours),
  endsAt: null,
  ...over,
});
const entry = (
  p: P,
  role: MyPlanEntry<P>["role"],
  membership: MyPlanEntry<P>["membership"] = "approved",
): MyPlanEntry<P> => ({ plan: p, role, membership });

describe("isPastPlan", () => {
  it("finished and cancelled plans are past", () => {
    expect(isPastPlan(plan("a", 24, { status: "completed" }), NOW)).toBe(true);
    expect(isPastPlan(plan("a", 24, { status: "cancelled" }), NOW)).toBe(true);
  });

  it("uses the end time when there is one", () => {
    expect(isPastPlan(plan("a", -5, { endsAt: at(-1) }), NOW)).toBe(true);
    expect(isPastPlan(plan("a", -5, { endsAt: at(1) }), new Date(NOW))).toBe(false);
  });

  it("assumes a few hours when there is no end time", () => {
    expect(isPastPlan(plan("a", -(DEFAULT_PLAN_HOURS - 1)), NOW)).toBe(false);
    expect(isPastPlan(plan("a", -(DEFAULT_PLAN_HOURS + 1)), NOW)).toBe(true);
  });

  it("an upcoming plan is not past", () => {
    expect(isPastPlan(plan("a", 48), NOW)).toBe(false);
    expect(isPastPlan(plan("a", 48, { status: "draft" }), NOW)).toBe(false);
  });
});

describe("isLateCancellation", () => {
  it("is late inside two hours of the start, and after it", () => {
    expect(isLateCancellation(at(1), NOW)).toBe(true);
    expect(isLateCancellation(at(-3), NOW)).toBe(true);
    expect(isLateCancellation(at(1.99), new Date(NOW))).toBe(true);
  });

  it("is not late with more than two hours to go", () => {
    expect(isLateCancellation(at(2), NOW)).toBe(false);
    expect(isLateCancellation(at(30), NOW)).toBe(false);
  });
});

describe("canLeave", () => {
  it("only a pending, confirmed or waitlisted member can leave", () => {
    for (const status of ["requested", "approved", "waitlisted"] as const)
      expect(canLeave(status)).toBe(true);
    for (const status of ["declined", "cancelled", "removed"] as const)
      expect(canLeave(status)).toBe(false);
    expect(canLeave(null)).toBe(false);
    expect(canLeave(undefined)).toBe(false);
  });
});

describe("bucketMyPlans", () => {
  it("sorts plans into Hosting, Going and Past", () => {
    const entries = [
      entry(plan("host-later", 72), "host"),
      entry(plan("host-soon", 24), "host"),
      entry(plan("host-draft", 100, { status: "draft" }), "host"),
      entry(plan("host-old", -48, { status: "completed" }), "host"),
      entry(plan("going-b", 50), "member", "requested"),
      entry(plan("going-a", 10), "member", "approved"),
      entry(plan("wait", 20), "member", "waitlisted"),
      entry(plan("went", -30), "member", "approved"),
      entry(plan("went-earlier", -80), "member", "approved"),
    ];
    const { hosting, going, past } = bucketMyPlans(entries, NOW);
    expect(hosting.map((e) => e.plan.id)).toEqual(["host-soon", "host-later", "host-draft"]);
    expect(going.map((e) => e.plan.id)).toEqual(["going-a", "wait", "going-b"]);
    // most recent first
    expect(past.map((e) => e.plan.id)).toEqual(["went", "host-old", "went-earlier"]);
  });

  it("hides memberships that ended without a seat, except for cancelled plans", () => {
    const entries = [
      entry(plan("declined", 24), "member", "declined"),
      entry(plan("left", 24), "member", "cancelled"),
      entry(plan("removed", 24), "member", "removed"),
      entry(plan("never-got-in", -30), "member", "requested"),
      entry(plan("cancelled-by-host", 24, { status: "cancelled" }), "member", "approved"),
      entry(plan("cancelled-pending", 24, { status: "cancelled" }), "member", "requested"),
    ];
    const { hosting, going, past } = bucketMyPlans(entries, NOW);
    expect(hosting).toEqual([]);
    expect(going).toEqual([]);
    expect(past.map((e) => e.plan.id).sort()).toEqual(["cancelled-by-host", "cancelled-pending"]);
  });

  it("lists a plan once even if it appears twice (host row and member row)", () => {
    const p = plan("same", 24);
    const { hosting, going } = bucketMyPlans([entry(p, "host"), entry(p, "member")], NOW);
    expect(hosting).toHaveLength(1);
    expect(going).toHaveLength(0);
  });

  it("breaks ties between plans starting together by id, and handles an empty list", () => {
    const { hosting } = bucketMyPlans(
      [entry(plan("b", 24), "host"), entry(plan("a", 24), "host")],
      NOW,
    );
    expect(hosting.map((e) => e.plan.id)).toEqual(["a", "b"]);
    expect(bucketMyPlans([], NOW)).toEqual({ hosting: [], going: [], past: [] });
  });
});

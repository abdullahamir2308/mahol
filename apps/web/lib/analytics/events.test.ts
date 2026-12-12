import { describe, expect, it } from "vitest";
import {
  ALLOWED_PROPERTIES,
  costBucket,
  EVENT_NAMES,
  isEventName,
  type AnalyticsEvents,
  type EventName,
  type TrackArgs,
} from "./events";

// The §13 P1 list, written out independently of the code under test.
const P1_EVENTS = [
  "signup_started",
  "otp_requested",
  "otp_verified",
  "onboarding_completed",
  "plan_viewed",
  "plan_shared",
  "plan_created",
  "plan_published",
  "join_requested",
  "join_approved",
  "join_declined",
  "membership_cancelled",
];

describe("event catalogue", () => {
  it("contains exactly the P1 events of docs/00-overview.md §13", () => {
    expect([...EVENT_NAMES].sort()).toEqual([...P1_EVENTS].sort());
  });

  it("names follow object_action", () => {
    for (const name of EVENT_NAMES) expect(name).toMatch(/^[a-z]+(_[a-z]+)+$/);
  });

  it("allows exactly the properties §13 lists", () => {
    expect(ALLOWED_PROPERTIES.onboarding_completed).toEqual(["city", "interests_count"]);
    expect(ALLOWED_PROPERTIES.plan_viewed).toEqual(["plan_id", "category", "audience", "source"]);
    expect(ALLOWED_PROPERTIES.plan_shared).toEqual(["channel"]);
    expect(ALLOWED_PROPERTIES.plan_published).toEqual([
      "category",
      "capacity",
      "cost_bucket",
      "audience",
    ]);
    expect(ALLOWED_PROPERTIES.membership_cancelled).toEqual(["late"]);
    for (const name of ["signup_started", "plan_created", "join_requested"] as const) {
      expect(ALLOWED_PROPERTIES[name]).toEqual([]);
    }
  });

  it("isEventName only accepts catalogue names", () => {
    expect(isEventName("plan_created")).toBe(true);
    expect(isEventName("plan_deleted")).toBe(false);
    expect(isEventName("toString")).toBe(false);
  });
});

// Compile-time checks: `tsc --noEmit` (pnpm typecheck) fails if any @ts-expect-error below stops
// being an error, which is what proves the names and property types are enforced.
describe("typed names and properties (checked by the compiler)", () => {
  type Args<E extends EventName> = TrackArgs<E>;

  it("accepts valid calls", () => {
    const noProps: Args<"plan_created"> = [];
    const withProps: Args<"plan_shared"> = [{ channel: "whatsapp" }];
    const published: Args<"plan_published"> = [
      { category: "hiking", capacity: 8, cost_bucket: costBucket(0), audience: "family" },
    ];
    expect([noProps, withProps, published]).toHaveLength(3);
  });

  it("rejects wrong shapes", () => {
    // @ts-expect-error: events with properties require them
    const missing: Args<"plan_shared"> = [];
    // @ts-expect-error: property values come from a fixed set
    const badChannel: Args<"plan_shared"> = [{ channel: "carrier-pigeon" }];
    // @ts-expect-error: unknown properties (such as a phone number) are not allowed
    const extra: Args<"plan_shared"> = [{ channel: "whatsapp", phone: "+923001234567" }];
    // @ts-expect-error: events without properties take none
    const unexpected: Args<"plan_created"> = [{ title: "Hike" }];
    // @ts-expect-error: wrong value type
    const wrongType: Args<"membership_cancelled"> = [{ late: "yes" }];
    // @ts-expect-error: unknown event names do not exist
    const name: keyof AnalyticsEvents = "plan_deleted";
    expect([missing, badChannel, extra, unexpected, wrongType, name]).toHaveLength(6);
  });
});

describe("costBucket", () => {
  it.each([
    [0, "free"],
    [-5, "free"],
    [Number.NaN, "free"],
    [1, "under_500"],
    [499, "under_500"],
    [500, "500_to_2000"],
    [2000, "500_to_2000"],
    [2001, "over_2000"],
  ])("%s PKR is %s", (pkr, bucket) => expect(costBucket(pkr)).toBe(bucket));
});

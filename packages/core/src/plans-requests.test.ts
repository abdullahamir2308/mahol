import { describe, expect, it } from "vitest";
import {
  approveWarning,
  declineEffect,
  decideBlock,
  isPlanFull,
  promotableFromWaitlist,
  sortByRequestedAt,
  spotsFree,
  spotsHeld,
  type RosterCounts,
} from "./plans-requests";

const counts = (over: Partial<RosterCounts> = {}): RosterCounts => ({
  capacity: 10,
  approved: 0,
  requested: 0,
  waitlisted: 0,
  ...over,
});

describe("spots", () => {
  it("requested and approved members hold a spot; waitlisted do not", () => {
    const c = counts({ approved: 3, requested: 2, waitlisted: 4 });
    expect(spotsHeld(c)).toBe(5);
    expect(spotsFree(c)).toBe(5);
    expect(isPlanFull(c)).toBe(false);
  });

  it("a plan is full when every spot is held, and free never goes below zero", () => {
    const c = counts({ capacity: 4, approved: 2, requested: 2 });
    expect(spotsFree(c)).toBe(0);
    expect(isPlanFull(c)).toBe(true);
    expect(spotsFree(counts({ capacity: 2, approved: 3 }))).toBe(0);
  });
});

describe("approveWarning", () => {
  it("warns when this approval confirms the last open place", () => {
    expect(approveWarning(counts({ capacity: 4, approved: 3, requested: 1 }))).toBe("last_spot");
    expect(approveWarning(counts({ capacity: 1, approved: 0, requested: 1 }))).toBe("last_spot");
  });

  it("does not warn while more places stay unconfirmed", () => {
    expect(approveWarning(counts({ capacity: 4, approved: 1, requested: 2 }))).toBeNull();
    expect(approveWarning(counts({ capacity: 10, approved: 0, requested: 1 }))).toBeNull();
  });
});

describe("declineEffect and waitlist promotion", () => {
  it("declining moves the waitlist up when somebody waits", () => {
    expect(declineEffect(counts({ waitlisted: 2 }))).toBe("promotes_waitlist");
    expect(declineEffect(counts())).toBeNull();
  });

  it("can fill as many places as are free and waiting", () => {
    expect(promotableFromWaitlist(counts({ capacity: 10, approved: 6, waitlisted: 3 }))).toBe(3);
    expect(promotableFromWaitlist(counts({ capacity: 10, approved: 9, waitlisted: 3 }))).toBe(1);
    expect(promotableFromWaitlist(counts({ capacity: 10, approved: 10, waitlisted: 3 }))).toBe(0);
    expect(promotableFromWaitlist(counts({ capacity: 10, approved: 2, waitlisted: 0 }))).toBe(0);
  });
});

describe("decideBlock", () => {
  const NOW = Date.parse("2026-12-12T08:00:00.000Z");
  const future = "2026-12-20T13:00:00.000Z";
  const past = "2026-12-12T07:00:00.000Z";

  it("lets the host decide on a live plan that hasn't started", () => {
    expect(decideBlock({ status: "published", startsAt: future }, NOW, "approve")).toBeNull();
    expect(decideBlock({ status: "full", startsAt: future }, new Date(NOW), "decline")).toBeNull();
  });

  it("blocks approving after the start but not declining", () => {
    expect(decideBlock({ status: "published", startsAt: past }, NOW, "approve")).toBe("started");
    expect(decideBlock({ status: "published", startsAt: past }, NOW, "decline")).toBeNull();
  });

  it("blocks both for plans that are not live", () => {
    for (const status of ["draft", "cancelled", "completed"] as const) {
      expect(decideBlock({ status, startsAt: future }, NOW, "approve")).toBe("not_live");
      expect(decideBlock({ status, startsAt: future }, NOW, "decline")).toBe("not_live");
    }
  });
});

describe("sortByRequestedAt", () => {
  it("answers the oldest request first and breaks ties by id, without changing the input", () => {
    const rows = [
      { id: "b", requestedAt: "2026-12-12T10:00:00.000Z" },
      { id: "c", requestedAt: "2026-12-12T09:00:00.000Z" },
      { id: "a", requestedAt: "2026-12-12T10:00:00.000Z" },
    ];
    expect(sortByRequestedAt(rows).map((r) => r.id)).toEqual(["c", "a", "b"]);
    expect(rows.map((r) => r.id)).toEqual(["b", "c", "a"]);
  });
});

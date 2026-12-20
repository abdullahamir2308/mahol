import { chainStub } from "@/lib/testing/chain-stub";
import { describe, expect, it } from "vitest";
import { dayOfStage, loadDayOf, type DayOfInput } from "./day-of";

const USER = "00000000-0000-4000-8000-000000000001";
const PLAN = "99999999-9999-4999-8999-999999999999";
const T = (iso: string) => new Date(iso);
const START = "2026-12-20T10:00:00.000Z";
const END = "2026-12-20T13:00:00.000Z";

const plan = (overrides: Partial<DayOfInput> = {}): DayOfInput => ({
  startsAt: START,
  endsAt: END,
  status: "published",
  isHost: false,
  membership: "approved",
  ...overrides,
});

const member = (row: { confirmed_at?: string | null; attended?: boolean | null } | null) =>
  chainStub({ data: row });

describe("dayOfStage", () => {
  it("reads the phase and the confirm window at a given moment", () => {
    expect(dayOfStage(plan(), T("2026-12-20T04:00:00.000Z"))).toEqual({
      phase: "upcoming",
      window: "open",
    });
    expect(dayOfStage(plan(), T("2026-12-18T04:00:00.000Z")).window).toBe("too_early");
    expect(dayOfStage(plan(), T("2026-12-20T11:00:00.000Z")).phase).toBe("in_progress");
    expect(dayOfStage(plan(), T("2026-12-20T14:00:00.000Z")).phase).toBe("ended");
  });
});

describe("loadDayOf", () => {
  it("shows nothing to a visitor who isn't signed in, without a query", async () => {
    const stub = member(null);
    expect(await loadDayOf(stub.client, null, PLAN, plan(), T("2026-12-20T04:00:00.000Z"))).toEqual(
      {
        kind: "none",
      },
    );
    expect(stub.calls).toEqual([]);
  });

  it.each(["draft", "cancelled"])("shows nothing for a %s plan", async (status) => {
    const stub = member({ confirmed_at: null });
    expect(
      await loadDayOf(stub.client, USER, PLAN, plan({ status }), T("2026-12-20T04:00:00.000Z")),
    ).toEqual({ kind: "none" });
  });

  describe("a member", () => {
    it("is asked to confirm within 24 hours of the start", async () => {
      expect(
        await loadDayOf(
          member({ confirmed_at: null }).client,
          USER,
          PLAN,
          plan(),
          T("2026-12-20T04:00:00.000Z"),
        ),
      ).toEqual({ kind: "confirm", confirmed: false });
    });

    it("sees that they already confirmed", async () => {
      expect(
        await loadDayOf(
          member({ confirmed_at: "2026-12-20T03:00:00Z" }).client,
          USER,
          PLAN,
          plan(),
          T("2026-12-20T04:00:00.000Z"),
        ),
      ).toEqual({ kind: "confirm", confirmed: true });
    });

    it("is not asked too early, and no query is made", async () => {
      const stub = member({ confirmed_at: null });
      expect(
        await loadDayOf(stub.client, USER, PLAN, plan(), T("2026-12-17T04:00:00.000Z")),
      ).toEqual({
        kind: "none",
      });
      expect(stub.calls).toEqual([]);
    });

    it("is not asked while the plan is running", async () => {
      expect(
        await loadDayOf(
          member({ confirmed_at: null }).client,
          USER,
          PLAN,
          plan(),
          T("2026-12-20T11:00:00.000Z"),
        ),
      ).toEqual({ kind: "none" });
    });

    it("is asked to rate once it is over, unless the host marked them as not there", async () => {
      const over = T("2026-12-20T14:00:00.000Z");
      expect(await loadDayOf(member({ attended: true }).client, USER, PLAN, plan(), over)).toEqual({
        kind: "member_rate",
      });
      expect(await loadDayOf(member({ attended: null }).client, USER, PLAN, plan(), over)).toEqual({
        kind: "member_rate",
      });
      expect(await loadDayOf(member({ attended: false }).client, USER, PLAN, plan(), over)).toEqual(
        {
          kind: "none",
        },
      );
    });

    it("is not offered anything when they are only requested, waitlisted or cancelled", async () => {
      for (const membership of ["requested", "waitlisted", "cancelled", null]) {
        expect(
          await loadDayOf(
            member({ confirmed_at: null }).client,
            USER,
            PLAN,
            plan({ membership }),
            T("2026-12-20T04:00:00.000Z"),
          ),
        ).toEqual({ kind: "none" });
      }
    });

    it("gets nothing when their row can't be read", async () => {
      expect(
        await loadDayOf(member(null).client, USER, PLAN, plan(), T("2026-12-20T04:00:00.000Z")),
      ).toEqual({ kind: "none" });
    });

    it("throws on a database error", async () => {
      const stub = chainStub({ error: { message: "boom", code: "XX000" } });
      await expect(
        loadDayOf(stub.client, USER, PLAN, plan(), T("2026-12-20T04:00:00.000Z")),
      ).rejects.toThrow();
    });
  });

  describe("the host", () => {
    const host = plan({ isHost: true, membership: "approved" });

    it("is asked to mark who came once it starts, and to see the results once it is over", async () => {
      const stub = member(null);
      expect(await loadDayOf(stub.client, USER, PLAN, host, T("2026-12-20T11:00:00.000Z"))).toEqual(
        {
          kind: "host_mark",
        },
      );
      expect(await loadDayOf(stub.client, USER, PLAN, host, T("2026-12-20T14:00:00.000Z"))).toEqual(
        {
          kind: "host_after",
        },
      );
      expect(stub.calls).toEqual([]);
    });

    it("never gets the confirm question for their own plan", async () => {
      expect(
        await loadDayOf(member(null).client, USER, PLAN, host, T("2026-12-20T04:00:00.000Z")),
      ).toEqual({ kind: "none" });
    });
  });
});

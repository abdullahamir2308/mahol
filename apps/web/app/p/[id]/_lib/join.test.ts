import { RPC_ERROR_CODES } from "@mahol/db";
import { describe, expect, it } from "vitest";
import en from "../../../../../../packages/i18n/messages/en.json";
import ur from "../../../../../../packages/i18n/messages/ur.json";
import { deriveJoinView, JOIN_ERROR_KEYS, joinErrorKey, signInHref, type JoinInput } from "./join";

const NOW = new Date("2026-12-12T10:00:00Z");
const FUTURE = "2026-12-20T13:00:00Z";

const base: JoinInput = {
  signedIn: true,
  isHost: false,
  membership: null,
  planStatus: "published",
  startsAt: FUTURE,
  joinMode: "approval",
  spotsLeft: 3,
};
const view = (patch: Partial<JoinInput> = {}) => deriveJoinView({ ...base, ...patch }, NOW);

describe("deriveJoinView", () => {
  it("logged out: sign in first, whatever the plan state", () => {
    expect(view({ signedIn: false })).toEqual({ kind: "sign-in" });
    expect(view({ signedIn: false, planStatus: "full" })).toEqual({ kind: "sign-in" });
  });

  it("the host gets no join button", () => {
    expect(view({ isHost: true })).toEqual({ kind: "host" });
    expect(view({ isHost: true, planStatus: "cancelled" })).toEqual({ kind: "host" });
  });

  it("approval plans say 'request', open plans say 'join'", () => {
    expect(view()).toEqual({ kind: "can-join", action: "request", full: false });
    expect(view({ joinMode: "open" })).toEqual({ kind: "can-join", action: "join", full: false });
  });

  it("unknown join mode falls back to the careful wording (request)", () => {
    expect(view({ joinMode: null })).toEqual({ kind: "can-join", action: "request", full: false });
  });

  it("a full plan offers the waitlist (by status or by the spot count)", () => {
    expect(view({ planStatus: "full" })).toEqual({
      kind: "can-join",
      action: "waitlist",
      full: true,
    });
    expect(view({ spotsLeft: 0 })).toEqual({ kind: "can-join", action: "waitlist", full: true });
  });

  it.each(["approved", "requested", "waitlisted"] as const)(
    "shows an existing %s membership",
    (membership) => {
      expect(view({ membership })).toEqual({ kind: "member", state: membership });
    },
  );

  it("an existing membership wins over a full or started plan", () => {
    expect(view({ membership: "approved", planStatus: "full" })).toMatchObject({
      state: "approved",
    });
    expect(view({ membership: "approved", startsAt: "2026-12-01T00:00:00Z" })).toMatchObject({
      state: "approved",
    });
  });

  it("declined and removed members are not offered the button (join_plan refuses them)", () => {
    expect(view({ membership: "declined" })).toEqual({ kind: "member", state: "declined" });
    expect(view({ membership: "removed" })).toEqual({ kind: "member", state: "declined" });
  });

  it("a cancelled membership may join again", () => {
    expect(view({ membership: "cancelled" })).toEqual({
      kind: "can-join",
      action: "request",
      full: false,
    });
  });

  it("closed plans: cancelled, completed, already started", () => {
    expect(view({ planStatus: "cancelled" })).toEqual({ kind: "closed", reason: "cancelled" });
    expect(view({ planStatus: "completed" })).toEqual({ kind: "closed", reason: "completed" });
    expect(view({ startsAt: "2026-12-12T09:59:59Z" })).toEqual({
      kind: "closed",
      reason: "started",
    });
    expect(view({ startsAt: "2026-12-12T10:00:00Z" })).toEqual({
      kind: "closed",
      reason: "started",
    });
  });
});

describe("joinErrorKey", () => {
  it("maps every error code join_plan can raise to its own message", () => {
    for (const code of [
      "not_authenticated",
      "invalid_input",
      "account_inactive",
      "profile_incomplete",
      "plan_not_found",
      "already_host",
      "plan_not_joinable",
      "plan_started",
      "join_not_allowed",
    ]) {
      expect(joinErrorKey(code)).toBe(code);
    }
  });

  it("every other code, and unknown ones, get the generic message", () => {
    for (const code of RPC_ERROR_CODES) {
      expect(JOIN_ERROR_KEYS).toContain(joinErrorKey(code));
    }
    expect(joinErrorKey("member_not_found")).toBe("generic");
    expect(joinErrorKey("unknown")).toBe("generic");
    expect(joinErrorKey("")).toBe("generic");
    expect(joinErrorKey("generic")).toBe("generic");
  });

  it("every key has text in English and Urdu", () => {
    for (const key of JOIN_ERROR_KEYS) {
      expect(en.plan.join.errors[key], `en ${key}`).toBeTruthy();
      expect(ur.plan.join.errors[key], `ur ${key}`).toBeTruthy();
    }
  });
});

describe("signInHref", () => {
  it("sends visitors to sign-in with this plan as the way back", () => {
    expect(signInHref("b1e894ce-effd-48cd-b472-14a9ee37cbb2")).toBe(
      "/sign-in?next=%2Fp%2Fb1e894ce-effd-48cd-b472-14a9ee37cbb2",
    );
  });
});

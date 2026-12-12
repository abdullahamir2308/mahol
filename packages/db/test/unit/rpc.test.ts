import { describe, expect, it } from "vitest";
import { MaholDbError, RPC_ERROR_CODES, toMaholDbError } from "../../src/errors";
import {
  cancelMembership,
  completeOnboarding,
  decideRequest,
  joinPlan,
  promoteWaitlist,
} from "../../src/rpc";
import { createFakeClient } from "./fake-client";

const PLAN = "33333333-3333-4333-8333-333333333333";
const MEMBER = "77777777-7777-4777-8777-777777777777";
const membership = { id: MEMBER, plan_id: PLAN, status: "requested" };

describe("RPC wrappers", () => {
  it("joinPlan calls join_plan with p_plan_id", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:join_plan": [{ data: membership, error: null }],
    });
    expect(await joinPlan(client, PLAN)).toEqual(membership);
    expect(rpcCalls).toEqual([{ fn: "join_plan", args: { p_plan_id: PLAN } }]);
  });

  it("decideRequest passes the decision", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:decide_request": [{ data: membership, error: null }],
    });
    await decideRequest(client, MEMBER, false);
    expect(rpcCalls[0]).toEqual({
      fn: "decide_request",
      args: { p_member_id: MEMBER, p_approve: false },
    });
  });

  it("cancelMembership trims the reason and omits an empty one", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:cancel_membership": [
        { data: membership, error: null },
        { data: membership, error: null },
      ],
    });
    await cancelMembership(client, PLAN, "  exam  ");
    await cancelMembership(client, PLAN, "   ");
    expect(rpcCalls.map((c) => c.args)).toEqual([
      { p_plan_id: PLAN, p_reason: "exam" },
      { p_plan_id: PLAN },
    ]);
  });

  it("cancelMembership rejects an over-long reason locally", async () => {
    const { client, rpcCalls } = createFakeClient({});
    await expect(cancelMembership(client, PLAN, "x".repeat(501))).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(rpcCalls).toHaveLength(0);
  });

  it("promoteWaitlist returns the promoted count", async () => {
    const { client } = createFakeClient({ "rpc:promote_waitlist": [{ data: 2, error: null }] });
    expect(await promoteWaitlist(client, PLAN)).toBe(2);
  });

  it("validates ids before calling the database", async () => {
    const { client, rpcCalls } = createFakeClient({});
    await expect(joinPlan(client, "x")).rejects.toBeInstanceOf(MaholDbError);
    await expect(decideRequest(client, "x", true)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(promoteWaitlist(client, "")).rejects.toMatchObject({ code: "invalid_input" });
    expect(rpcCalls).toHaveLength(0);
  });

  it("maps RPC errors to stable codes", async () => {
    const { client } = createFakeClient({
      "rpc:join_plan": [
        { data: null, error: { message: "plan_not_found", code: "P0002", details: null } },
      ],
    });
    await expect(joinPlan(client, PLAN)).rejects.toMatchObject({
      code: "plan_not_found",
      sqlState: "P0002",
    });
  });

  it("treats an empty response as an unknown error", async () => {
    const { client } = createFakeClient({ "rpc:join_plan": [{ data: null, error: null }] });
    await expect(joinPlan(client, PLAN)).rejects.toMatchObject({ code: "unknown" });
  });
});

describe("toMaholDbError", () => {
  it("recognises every RPC error code", () => {
    for (const code of RPC_ERROR_CODES) {
      expect(toMaholDbError({ message: code }).code).toBe(code);
    }
  });

  it("recognises guard codes and falls back to unknown", () => {
    expect(toMaholDbError({ message: "gender_locked", code: "42501" }).code).toBe("gender_locked");
    expect(
      toMaholDbError({ message: "new row violates row-level security policy", code: "42501" }).code,
    ).toBe("unknown");
    expect(toMaholDbError({ message: "" }).message).toBe("Database error");
  });

  it("completeOnboarding maps the arguments and the database's error codes", async () => {
    const args = {
      firstName: "Sana",
      lastInitial: "K",
      gender: "female" as const,
      isAdult: true,
      cityId: PLAN,
      interestIds: [PLAN, MEMBER],
      locale: "ur" as const,
    };
    const { client, rpcCalls } = createFakeClient({
      "rpc:complete_onboarding": [
        { data: null, error: null },
        { data: null, error: { message: "invalid_input", code: "22023", details: "city" } },
      ],
    });
    await completeOnboarding(client, args);
    expect(rpcCalls[0]).toEqual({
      fn: "complete_onboarding",
      args: {
        p_first_name: "Sana",
        p_last_initial: "K",
        p_gender: "female",
        p_is_adult: true,
        p_city_id: PLAN,
        p_interest_ids: [PLAN, MEMBER],
        p_locale: "ur",
      },
    });
    await expect(completeOnboarding(client, args)).rejects.toMatchObject({
      code: "invalid_input",
      details: "city",
    });
  });
});

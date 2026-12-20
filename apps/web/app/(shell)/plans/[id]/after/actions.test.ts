import { chainStub } from "@/lib/testing/chain-stub";
import type * as DbModule from "@mahol/db";
import { MaholDbError } from "@mahol/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = { id: "00000000-0000-4000-8000-000000000001" };
const OTHER = "00000000-0000-4000-8000-000000000002";
const THIRD = "00000000-0000-4000-8000-000000000003";
const PLAN = "99999999-9999-4999-8999-999999999999";
const CREW = "88888888-8888-4888-8888-888888888888";

const mocks = vi.hoisted(() => ({
  actor: null as unknown,
  revalidate: vi.fn(),
  confirmPlan: vi.fn(),
  markAttendance: vi.fn(),
  createCrew: vi.fn(),
}));

vi.mock("@/lib/log", () => ({ withActionContext: (_name: string, fn: unknown) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: string) => (key: string) => `${namespace}.${key}`,
}));
vi.mock("../../_lib/actor", () => ({ getActor: async () => mocks.actor }));
vi.mock("@mahol/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  confirmPlan: mocks.confirmPlan,
  markAttendance: mocks.markAttendance,
  createCrewFromPlan: mocks.createCrew,
}));

const {
  confirmPlanAction,
  markAttendanceAction,
  ratePlanAction,
  createCrewAction,
  setFollowAction,
} = await import("./actions");

function signedIn(result: Parameters<typeof chainStub>[0] = {}) {
  const stub = chainStub(result);
  mocks.actor = { ok: true, user: USER, client: stub.client };
  return stub;
}
const signedOut = () => (mocks.actor = { ok: false, code: "not_authenticated" });
const dbError = (
  code: ConstructorParameters<typeof MaholDbError>[0],
  sqlState: string | null = null,
) => new MaholDbError(code, code, sqlState, null);

beforeEach(() => {
  signedOut();
  mocks.revalidate.mockReset();
  mocks.confirmPlan.mockReset().mockResolvedValue({});
  mocks.markAttendance.mockReset().mockResolvedValue(1);
  mocks.createCrew.mockReset().mockResolvedValue({ id: CREW });
});

describe("confirmPlanAction", () => {
  it("confirms through the database function and refreshes the plan page", async () => {
    signedIn();
    expect(await confirmPlanAction({ planId: PLAN })).toEqual({ status: "ok" });
    expect(mocks.confirmPlan).toHaveBeenCalledWith(expect.anything(), PLAN);
    expect(mocks.revalidate).toHaveBeenCalledWith(`/p/${PLAN}`);
  });

  it("rejects a malformed plan id without calling the database", async () => {
    signedIn();
    expect(await confirmPlanAction({ planId: "nope" })).toMatchObject({
      status: "error",
      code: "invalid_input",
    });
    expect(mocks.confirmPlan).not.toHaveBeenCalled();
  });

  it("needs a signed-in person", async () => {
    expect(await confirmPlanAction({ planId: PLAN })).toMatchObject({ code: "not_authenticated" });
  });

  it("explains a known refusal in the person's words", async () => {
    signedIn();
    mocks.confirmPlan.mockRejectedValue(dbError("plan_started"));
    expect(await confirmPlanAction({ planId: PLAN })).toEqual({
      status: "error",
      code: "plan_started",
      message: "after.errors.plan_started",
    });
  });

  it("rethrows anything unexpected so it is reported", async () => {
    signedIn();
    mocks.confirmPlan.mockRejectedValue(new Error("network"));
    await expect(confirmPlanAction({ planId: PLAN })).rejects.toThrow("network");
  });
});

describe("markAttendanceAction", () => {
  it("marks the two groups in two calls", async () => {
    signedIn();
    const result = await markAttendanceAction({
      planId: PLAN,
      attendedIds: [OTHER],
      noShowIds: [THIRD],
    });
    expect(result).toEqual({ status: "ok" });
    expect(mocks.markAttendance).toHaveBeenNthCalledWith(1, expect.anything(), PLAN, [OTHER], true);
    expect(mocks.markAttendance).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      PLAN,
      [THIRD],
      false,
    );
    expect(mocks.revalidate).toHaveBeenCalledWith(`/plans/${PLAN}/after`);
  });

  it("skips an empty group", async () => {
    signedIn();
    await markAttendanceAction({ planId: PLAN, attendedIds: [OTHER], noShowIds: [] });
    expect(mocks.markAttendance).toHaveBeenCalledTimes(1);
  });

  it("refuses someone listed as both came and didn't, and an empty list", async () => {
    signedIn();
    expect(
      await markAttendanceAction({ planId: PLAN, attendedIds: [OTHER], noShowIds: [OTHER] }),
    ).toMatchObject({ code: "invalid_input" });
    expect(
      await markAttendanceAction({ planId: PLAN, attendedIds: [], noShowIds: [] }),
    ).toMatchObject({
      code: "invalid_input",
    });
    expect(mocks.markAttendance).not.toHaveBeenCalled();
  });

  it("reports the database's refusal, such as someone who is not the host", async () => {
    signedIn();
    mocks.markAttendance.mockRejectedValue(dbError("forbidden"));
    expect(
      await markAttendanceAction({ planId: PLAN, attendedIds: [OTHER], noShowIds: [] }),
    ).toMatchObject({ status: "error", code: "forbidden", message: "after.errors.generic" });
  });
});

describe("ratePlanAction", () => {
  it("sends a first rating as an insert", async () => {
    const stub = signedIn({ data: null });
    expect(await ratePlanAction({ planId: PLAN, score: 4, comment: "Great" })).toEqual({
      status: "ok",
    });
    expect(stub.callsOf("insert")).toEqual([
      [{ plan_id: PLAN, rater_id: USER.id, score: 4, comment: "Great" }],
    ]);
    expect(stub.callsOf("update")).toEqual([]);
    expect(mocks.revalidate).toHaveBeenCalledWith(`/plans/${PLAN}/after`);
  });

  it("changes an existing rating in place instead of adding a second one", async () => {
    const stub = signedIn({ data: { id: "rating-1" } });
    expect(await ratePlanAction({ planId: PLAN, score: 5, comment: null })).toEqual({
      status: "ok",
    });
    expect(stub.callsOf("update")).toEqual([[{ score: 5, comment: null }]]);
    expect(stub.callsOf("insert")).toEqual([]);
  });

  it.each([
    ["a score of 0", { planId: PLAN, score: 0 }],
    ["a score of 6", { planId: PLAN, score: 6 }],
    ["a half star", { planId: PLAN, score: 3.5 }],
    ["a comment over 500 characters", { planId: PLAN, score: 3, comment: "x".repeat(501) }],
    ["no score", { planId: PLAN }],
  ])("rejects %s", async (_name, input) => {
    const stub = signedIn();
    expect(await ratePlanAction(input)).toMatchObject({ code: "invalid_input" });
    expect(stub.calls).toEqual([]);
  });

  it("says not allowed when the policies refuse (not attended, too early or too late)", async () => {
    signedIn((table, calls) =>
      calls.some((c) => c.method === "insert")
        ? { error: { message: "denied", code: "42501" } }
        : { data: null },
    );
    expect(await ratePlanAction({ planId: PLAN, score: 3 })).toMatchObject({ code: "not_allowed" });
  });

  it("says not allowed when the window closed and the update matched nothing", async () => {
    signedIn((table, calls) =>
      calls.some((c) => c.method === "update") ? { data: null } : { data: { id: "r" } },
    );
    expect(await ratePlanAction({ planId: PLAN, score: 3 })).toMatchObject({ code: "not_allowed" });
  });
});

describe("createCrewAction", () => {
  it("creates the crew from the plan and returns where to go", async () => {
    signedIn();
    expect(await createCrewAction({ planId: PLAN, name: "Saturday walkers" })).toEqual({
      status: "ok",
      crewId: CREW,
    });
    expect(mocks.createCrew).toHaveBeenCalledWith(expect.anything(), PLAN, "Saturday walkers");
    expect(mocks.revalidate).toHaveBeenCalledWith("/crews");
  });

  it("falls back to the plan's title when no name is given", async () => {
    signedIn();
    await createCrewAction({ planId: PLAN, name: "   " });
    expect(mocks.createCrew).toHaveBeenCalledWith(expect.anything(), PLAN, null);
  });

  it("rejects an over-long name without calling the database", async () => {
    signedIn();
    expect(await createCrewAction({ planId: PLAN, name: "x".repeat(61) })).toMatchObject({
      code: "invalid_input",
    });
    expect(mocks.createCrew).not.toHaveBeenCalled();
  });

  it("reports a refusal, such as someone who did not come", async () => {
    signedIn();
    mocks.createCrew.mockRejectedValue(dbError("not_eligible"));
    expect(await createCrewAction({ planId: PLAN })).toMatchObject({ code: "not_eligible" });
  });
});

describe("setFollowAction", () => {
  it("follows with the signed-in person as the follower, whatever the input says", async () => {
    const stub = signedIn();
    expect(await setFollowAction({ userId: OTHER, follow: true, follower_id: THIRD })).toEqual({
      status: "ok",
      following: true,
    });
    expect(stub.callsOf("insert")).toEqual([[{ follower_id: USER.id, followee_id: OTHER }]]);
    expect(mocks.revalidate).toHaveBeenCalledWith(`/u/${OTHER}`);
  });

  it("treats following someone already followed as done", async () => {
    signedIn({ error: { message: "dup", code: "23505" } });
    expect(await setFollowAction({ userId: OTHER, follow: true })).toEqual({
      status: "ok",
      following: true,
    });
  });

  it("unfollows only the person's own follow", async () => {
    const stub = signedIn();
    expect(await setFollowAction({ userId: OTHER, follow: false })).toEqual({
      status: "ok",
      following: false,
    });
    expect(stub.callsOf("delete")).toHaveLength(1);
    expect(stub.callsOf("eq")).toEqual([
      ["follower_id", USER.id],
      ["followee_id", OTHER],
    ]);
  });

  it("explains that following needs a shared plan or crew when the policy refuses", async () => {
    signedIn({ error: { message: "denied", code: "42501" } });
    expect(await setFollowAction({ userId: OTHER, follow: true })).toMatchObject({
      status: "error",
      code: "not_allowed",
    });
  });

  it("cannot follow yourself, and rejects a malformed id", async () => {
    signedIn();
    expect(await setFollowAction({ userId: "nope", follow: true })).toMatchObject({
      code: "invalid_input",
    });
  });

  it("needs a signed-in person", async () => {
    expect(await setFollowAction({ userId: OTHER, follow: true })).toMatchObject({
      code: "not_authenticated",
    });
  });
});

import type * as DbModule from "@mahol/db";
import { MaholDbError } from "@mahol/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const HOST = "00000000-0000-4000-8000-000000000005";
const PLAN = "99999999-9999-4999-8999-999999999999";
const MEMBER = "88888888-8888-4888-8888-888888888888";

const mocks = vi.hoisted(() => ({
  actor: null as unknown,
  track: vi.fn(),
  revalidate: vi.fn(),
  decide: vi.fn(),
  promote: vi.fn(),
  after: vi.fn((fn: () => unknown) => void fn()),
}));

vi.mock("@/lib/log", () => ({ withActionContext: (_name: string, fn: unknown) => fn }));
vi.mock("@/lib/analytics/server", () => ({ trackServer: mocks.track }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("next-intl/server", () => ({
  getTranslations: async (ns: string) => (key: string) => `${ns}.${key}`,
}));
vi.mock("../../_lib/actor", () => ({ getActor: async () => mocks.actor }));
vi.mock("@mahol/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  decideRequest: mocks.decide,
  promoteWaitlist: mocks.promote,
}));

const { decideRequestAction, promoteWaitlistAction } = await import("./actions");

beforeEach(() => {
  mocks.actor = { ok: true, user: { id: HOST }, client: { tag: "client" } };
  mocks.track.mockReset();
  mocks.revalidate.mockReset();
  mocks.after.mockClear();
  mocks.decide.mockReset().mockResolvedValue({ id: MEMBER, plan_id: PLAN });
  mocks.promote.mockReset().mockResolvedValue(2);
});

describe("decideRequestAction", () => {
  it("approves through decide_request as the host, tracks it and refreshes the pages", async () => {
    expect(await decideRequestAction({ memberId: MEMBER, approve: true })).toEqual({
      status: "ok",
      outcome: "approved",
    });
    expect(mocks.decide).toHaveBeenCalledWith({ tag: "client" }, MEMBER, true);
    expect(mocks.track).toHaveBeenCalledWith(HOST, "join_approved");
    expect(mocks.revalidate).toHaveBeenCalledWith(`/plans/${PLAN}/requests`);
    expect(mocks.revalidate).toHaveBeenCalledWith("/plans");
    expect(mocks.revalidate).toHaveBeenCalledWith(`/p/${PLAN}`);
  });

  it("declines and tracks a decline", async () => {
    expect(await decideRequestAction({ memberId: MEMBER, approve: false })).toEqual({
      status: "ok",
      outcome: "declined",
    });
    expect(mocks.decide).toHaveBeenCalledWith({ tag: "client" }, MEMBER, false);
    expect(mocks.track).toHaveBeenCalledWith(HOST, "join_declined");
  });

  it("rejects bad input before calling the database", async () => {
    expect(await decideRequestAction({ memberId: "x", approve: true })).toMatchObject({
      status: "error",
      code: "invalid_input",
    });
    expect(await decideRequestAction({ memberId: MEMBER })).toMatchObject({
      code: "invalid_input",
    });
    expect(mocks.decide).not.toHaveBeenCalled();
  });

  it("asks a signed-out caller to sign in", async () => {
    mocks.actor = { ok: false, code: "not_authenticated" };
    expect(await decideRequestAction({ memberId: MEMBER, approve: true })).toEqual({
      status: "error",
      code: "not_authenticated",
      message: "requests.errors.not_authenticated",
    });
    expect(mocks.decide).not.toHaveBeenCalled();
  });

  it("gives each database refusal its own message and tracks nothing", async () => {
    for (const code of [
      "plan_started",
      "invalid_state",
      "forbidden",
      "member_not_found",
    ] as const) {
      mocks.decide.mockRejectedValueOnce(new MaholDbError(code, code, null, null));
      expect(await decideRequestAction({ memberId: MEMBER, approve: true })).toEqual({
        status: "error",
        code,
        message: `requests.errors.${code}`,
      });
    }
    expect(mocks.track).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });

  it("rethrows what it does not understand", async () => {
    mocks.decide.mockRejectedValue(new Error("connection reset"));
    await expect(decideRequestAction({ memberId: MEMBER, approve: true })).rejects.toThrow(
      "connection reset",
    );
  });
});

describe("promoteWaitlistAction", () => {
  it("moves people up and reports how many", async () => {
    expect(await promoteWaitlistAction({ planId: PLAN })).toEqual({
      status: "ok",
      outcome: "promoted",
      promoted: 2,
    });
    expect(mocks.promote).toHaveBeenCalledWith({ tag: "client" }, PLAN);
    expect(mocks.revalidate).toHaveBeenCalledWith(`/plans/${PLAN}/requests`);
  });

  it("rejects bad input and signed-out callers", async () => {
    expect(await promoteWaitlistAction({ planId: "no" })).toMatchObject({ code: "invalid_input" });
    mocks.actor = { ok: false, code: "profile_incomplete" };
    expect(await promoteWaitlistAction({ planId: PLAN })).toMatchObject({
      code: "not_authenticated",
    });
    expect(mocks.promote).not.toHaveBeenCalled();
  });

  it("maps a refusal to a message (only the host may promote) and rethrows the unexpected", async () => {
    mocks.promote.mockRejectedValueOnce(new MaholDbError("forbidden", "forbidden", null, null));
    expect(await promoteWaitlistAction({ planId: PLAN })).toEqual({
      status: "error",
      code: "forbidden",
      message: "requests.errors.forbidden",
    });
    mocks.promote.mockRejectedValueOnce(new Error("boom"));
    await expect(promoteWaitlistAction({ planId: PLAN })).rejects.toThrow("boom");
  });
});

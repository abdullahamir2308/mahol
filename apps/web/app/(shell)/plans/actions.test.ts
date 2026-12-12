import type * as DbModule from "@mahol/db";
import { MaholDbError } from "@mahol/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, type RecordedCall } from "./_lib/fake-supabase";

const USER = { id: "00000000-0000-4000-8000-000000000001" };
const PLAN = "99999999-9999-4999-8999-999999999999";

const mocks = vi.hoisted(() => ({
  actor: null as unknown,
  track: vi.fn(),
  revalidate: vi.fn(),
  cancel: vi.fn(),
  after: vi.fn((fn: () => unknown) => void fn()),
  removeCovers: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@/lib/log", () => ({
  withActionContext: (_name: string, fn: unknown) => fn,
  logger: { warn: mocks.warn },
}));
vi.mock("@/lib/covers/storage", () => ({ removeStaleCovers: mocks.removeCovers }));
vi.mock("@/lib/analytics/server", () => ({ trackServer: mocks.track }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("next-intl/server", () => ({
  getTranslations: async (ns: string) => (key: string) => `${ns}.${key}`,
}));
vi.mock("./_lib/actor", () => ({ getActor: async () => mocks.actor }));
vi.mock("@mahol/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  cancelMembership: mocks.cancel,
}));

const { leavePlanAction, deleteDraftAction } = await import("./actions");

function signedIn(
  respond: (call: RecordedCall) => { data?: unknown; error?: unknown } | undefined,
) {
  const db = fakeSupabase(respond as Parameters<typeof fakeSupabase>[0]);
  mocks.actor = { ok: true, user: USER, client: db.client };
  return db;
}

beforeEach(() => {
  mocks.actor = { ok: false, code: "not_authenticated" };
  mocks.track.mockReset();
  mocks.revalidate.mockReset();
  mocks.cancel.mockReset().mockResolvedValue({});
  mocks.after.mockClear();
  mocks.removeCovers.mockReset().mockResolvedValue(0);
  mocks.warn.mockReset();
});

describe("leavePlanAction", () => {
  it("leaves through the database function and tracks an early cancellation", async () => {
    signedIn(() => ({ data: { starts_at: new Date(Date.now() + 3 * 86_400_000).toISOString() } }));
    const result = await leavePlanAction({ planId: PLAN, reason: "  Sick  " });

    expect(result).toEqual({ status: "ok" });
    expect(mocks.cancel).toHaveBeenCalledWith(expect.anything(), PLAN, "  Sick  ");
    expect(mocks.track).toHaveBeenCalledWith(USER.id, "membership_cancelled", { late: false });
    expect(mocks.revalidate).toHaveBeenCalledWith("/plans");
    expect(mocks.revalidate).toHaveBeenCalledWith(`/p/${PLAN}`);
  });

  it("tracks a late cancellation when the plan is about to start", async () => {
    signedIn(() => ({ data: { starts_at: new Date(Date.now() + 30 * 60_000).toISOString() } }));
    await leavePlanAction({ planId: PLAN });
    expect(mocks.cancel).toHaveBeenCalledWith(expect.anything(), PLAN, null);
    expect(mocks.track).toHaveBeenCalledWith(USER.id, "membership_cancelled", { late: true });
  });

  it("still leaves when the plan can no longer be read, and does not call it late", async () => {
    signedIn(() => ({ data: null }));
    expect(await leavePlanAction({ planId: PLAN })).toEqual({ status: "ok" });
    expect(mocks.track).toHaveBeenCalledWith(USER.id, "membership_cancelled", { late: false });
  });

  it("rejects bad input before touching anything", async () => {
    signedIn(() => undefined);
    const result = await leavePlanAction({ planId: "nope" });
    expect(result).toMatchObject({ status: "error", code: "invalid_input" });
    expect(await leavePlanAction({ planId: PLAN, reason: "x".repeat(501) })).toMatchObject({
      code: "invalid_input",
    });
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it("asks the signed-out visitor to sign in", async () => {
    expect(await leavePlanAction({ planId: PLAN })).toEqual({
      status: "error",
      code: "not_authenticated",
      message: "myPlans.leave.errors.not_authenticated",
    });
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it("turns a database refusal into a message in the person's language", async () => {
    signedIn(() => ({ data: null }));
    mocks.cancel.mockRejectedValue(
      new MaholDbError("host_cannot_leave", "host_cannot_leave", null, null),
    );
    expect(await leavePlanAction({ planId: PLAN })).toEqual({
      status: "error",
      code: "host_cannot_leave",
      message: "myPlans.leave.errors.host_cannot_leave",
    });
    expect(mocks.track).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });

  it("rethrows what it does not understand, so it reaches the logs", async () => {
    signedIn(() => ({ data: null }));
    mocks.cancel.mockRejectedValue(new Error("connection reset"));
    await expect(leavePlanAction({ planId: PLAN })).rejects.toThrow("connection reset");
  });
});

describe("deleteDraftAction", () => {
  it("deletes only the caller's own draft", async () => {
    const db = signedIn((call) => (call.op === "delete" ? { data: [{ id: PLAN }] } : undefined));
    expect(await deleteDraftAction({ planId: PLAN })).toEqual({ status: "ok" });

    const call = db.calls[0];
    expect(call).toMatchObject({ table: "plans", op: "delete" });
    expect(call?.filters).toEqual([
      { kind: "eq", column: "id", value: PLAN },
      { kind: "eq", column: "host_id", value: USER.id },
      { kind: "eq", column: "status", value: "draft" },
    ]);
    expect(mocks.revalidate).toHaveBeenCalledWith("/plans");
  });

  it("removes the draft's cover objects first, as the host (storage RLS), all of them", async () => {
    const db = signedIn((call) => (call.op === "delete" ? { data: [{ id: PLAN }] } : undefined));
    await deleteDraftAction({ planId: PLAN });
    expect(mocks.removeCovers).toHaveBeenCalledWith(db.client, PLAN, null);
  });

  it("still deletes the draft when cover cleanup fails, and logs it", async () => {
    mocks.removeCovers.mockRejectedValue(new Error("storage down"));
    signedIn((call) => (call.op === "delete" ? { data: [{ id: PLAN }] } : undefined));
    expect(await deleteDraftAction({ planId: PLAN })).toEqual({ status: "ok" });
    expect(mocks.warn).toHaveBeenCalledWith("draft cover cleanup failed", {
      error: "storage down",
    });
  });

  it("says the plan is gone when nothing matched (not theirs, not a draft, or deleted)", async () => {
    signedIn(() => ({ data: [] }));
    expect(await deleteDraftAction({ planId: PLAN })).toMatchObject({
      status: "error",
      code: "plan_not_found",
      message: "myPlans.deleteDraft.errors.generic",
    });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });

  it("rejects bad input and signed-out callers", async () => {
    signedIn(() => undefined);
    expect(await deleteDraftAction({ planId: 5 })).toMatchObject({ code: "invalid_input" });
    mocks.actor = { ok: false, code: "profile_incomplete" };
    expect(await deleteDraftAction({ planId: PLAN })).toMatchObject({ code: "not_authenticated" });
  });

  it("throws a database failure so it is reported", async () => {
    signedIn(() => ({ error: { message: "boom", code: "XX000" } }));
    await expect(deleteDraftAction({ planId: PLAN })).rejects.toMatchObject({
      name: "MaholDbError",
    });
  });
});

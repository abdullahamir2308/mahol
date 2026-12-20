import type * as DbModule from "@mahol/db";
import { MaholDbError, REPORT_REASONS } from "@mahol/db";
import { REPORT_REASON_CODES } from "@mahol/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dbErrorCode, errorKey, REPORT_ERROR_KEYS, zodCode } from "./errors";

const USER = { id: "00000000-0000-4000-8000-000000000001" };
const OTHER = "00000000-0000-4000-8000-000000000002";
const PLAN = "99999999-9999-4999-8999-999999999999";

const mocks = vi.hoisted(() => ({
  actor: null as unknown,
  report: vi.fn(),
  block: vi.fn(),
  unblock: vi.fn(),
  revalidate: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@/lib/log", () => ({
  withActionContext: (_name: string, fn: unknown) => fn,
  logger: { info: mocks.info, warn: mocks.warn },
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next-intl/server", () => ({
  getTranslations: async (ns: string) => (key: string) => `${ns}.${key}`,
}));
vi.mock("@/app/(shell)/plans/_lib/actor", () => ({ getActor: async () => mocks.actor }));
vi.mock("@mahol/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  reportContent: mocks.report,
  blockUser: mocks.block,
  unblockUser: mocks.unblock,
}));

const { reportContentAction, blockUserAction, unblockUserAction } = await import("./actions");

const dbError = (code: string) => new MaholDbError(code as never, code, "P0001", null);

beforeEach(() => {
  mocks.actor = { ok: true, user: USER, client: { fake: true } };
  mocks.report.mockReset().mockResolvedValue({ created_at: new Date().toISOString() });
  mocks.block.mockReset().mockResolvedValue(undefined);
  mocks.unblock.mockReset().mockResolvedValue(true);
  mocks.revalidate.mockReset();
});

describe("reportContentAction", () => {
  it("files a report through report_content with trimmed details", async () => {
    const result = await reportContentAction({
      targetType: "plan",
      targetId: PLAN,
      reason: "spam",
      details: "  selling stuff  ",
    });
    expect(result).toEqual({ status: "ok", existing: false, blocked: false, blockFailed: false });
    expect(mocks.report).toHaveBeenCalledWith(
      { fake: true },
      { type: "plan", id: PLAN },
      "spam",
      "selling stuff",
    );
  });

  it("recognises an earlier open report for the same target", async () => {
    mocks.report.mockResolvedValue({ created_at: "2026-12-01T00:00:00Z" });
    const result = await reportContentAction({
      targetType: "user",
      targetId: OTHER,
      reason: "spam",
    });
    expect(result).toMatchObject({ status: "ok", existing: true });
  });

  it("also blocks when asked (people only)", async () => {
    const result = await reportContentAction({
      targetType: "user",
      targetId: OTHER,
      reason: "harassment",
      alsoBlock: true,
    });
    expect(result).toMatchObject({ status: "ok", blocked: true });
    expect(mocks.block).toHaveBeenCalledWith({ fake: true }, OTHER);
  });

  it("keeps the report when the extra block fails", async () => {
    mocks.block.mockRejectedValue(dbError("user_not_found"));
    const result = await reportContentAction({
      targetType: "user",
      targetId: OTHER,
      reason: "harassment",
      alsoBlock: true,
    });
    expect(result).toMatchObject({ status: "ok", blocked: false, blockFailed: true });
  });

  it("surfaces the 10-per-day limit with its own message", async () => {
    mocks.report.mockRejectedValue(dbError("rate_limited"));
    const result = await reportContentAction({
      targetType: "plan",
      targetId: PLAN,
      reason: "spam",
    });
    expect(result).toEqual({
      status: "error",
      code: "rate_limited",
      message: "safety.report.errors.rate_limited",
    });
  });

  it("validates input and the session before calling the database", async () => {
    expect(
      await reportContentAction({ targetType: "plan", targetId: PLAN, reason: "keyword_filter" }),
    ).toMatchObject({ status: "error", code: "invalid_reason" });
    expect(
      await reportContentAction({
        targetType: "plan",
        targetId: PLAN,
        reason: "spam",
        details: "x".repeat(1001),
      }),
    ).toMatchObject({ status: "error", code: "details_too_long" });
    mocks.actor = { ok: false, code: "not_authenticated" };
    expect(
      await reportContentAction({ targetType: "plan", targetId: PLAN, reason: "spam" }),
    ).toMatchObject({ status: "error", message: "safety.report.errors.not_authenticated" });
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("rethrows unexpected errors", async () => {
    mocks.report.mockRejectedValue(new Error("boom"));
    await expect(
      reportContentAction({ targetType: "plan", targetId: PLAN, reason: "spam" }),
    ).rejects.toThrow("boom");
  });
});

describe("block and unblock", () => {
  it("blocks through block_user without re-rendering the page under the dialog", async () => {
    expect(await blockUserAction({ userId: OTHER })).toEqual({ status: "ok" });
    expect(mocks.block).toHaveBeenCalledWith({ fake: true }, OTHER);
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });

  it("refuses blocking yourself and bad ids", async () => {
    expect(await blockUserAction({ userId: USER.id })).toMatchObject({ status: "error" });
    expect(await blockUserAction({ userId: "x" })).toMatchObject({ status: "error" });
    expect(mocks.block).not.toHaveBeenCalled();
  });

  it("maps user_not_found", async () => {
    mocks.block.mockRejectedValue(dbError("user_not_found"));
    expect(await blockUserAction({ userId: OTHER })).toMatchObject({
      message: "safety.block.errors.user_not_found",
    });
  });

  it("unblocks", async () => {
    expect(await unblockUserAction({ userId: OTHER })).toEqual({ status: "ok" });
    expect(mocks.unblock).toHaveBeenCalledWith({ fake: true }, OTHER);
  });
});

describe("errors helpers", () => {
  it("maps known codes and falls back to generic", () => {
    expect(errorKey(REPORT_ERROR_KEYS, "rate_limited")).toBe("rate_limited");
    expect(errorKey(REPORT_ERROR_KEYS, "whatever")).toBe("generic");
    expect(dbErrorCode(dbError("rate_limited"))).toBe("rate_limited");
    expect(dbErrorCode(new Error("x"))).toBe("generic");
    expect(zodCode([{ message: "invalid_reason" }], ["invalid_reason"])).toBe("invalid_reason");
    expect(zodCode([{ message: "Invalid UUID" }], ["invalid_reason"])).toBe("invalid_input");
  });

  it("core and db agree on the report reasons", () => {
    expect([...REPORT_REASON_CODES].sort()).toEqual([...REPORT_REASONS].sort());
  });
});

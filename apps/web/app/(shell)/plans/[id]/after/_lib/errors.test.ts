import { MaholDbError } from "@mahol/db";
import { describe, expect, it } from "vitest";
import { afterErrorCode, afterErrorKey } from "./errors";

describe("afterErrorKey", () => {
  it.each([
    "not_authenticated",
    "invalid_input",
    "plan_not_found",
    "membership_not_found",
    "plan_not_joinable",
    "plan_started",
    "plan_not_started",
    "attendance_closed",
    "invalid_state",
    "member_not_found",
    "not_eligible",
    "not_allowed",
  ])("keeps the known code %s", (code) => expect(afterErrorKey(code)).toBe(code));

  it("shows the generic message for anything else", () => {
    expect(afterErrorKey("duplicate")).toBe("generic");
    expect(afterErrorKey("rate_limited_by_someone")).toBe("generic");
    expect(afterErrorKey("")).toBe("generic");
  });
});

describe("afterErrorCode", () => {
  it("passes a stable code from a database function through", () => {
    expect(afterErrorCode(new MaholDbError("plan_started", "plan_started", "P0001", null))).toBe(
      "plan_started",
    );
  });

  it("reads a refused direct write as not allowed, and a duplicate as a duplicate", () => {
    expect(afterErrorCode(new MaholDbError("unknown", "denied", "42501", null))).toBe(
      "not_allowed",
    );
    expect(afterErrorCode(new MaholDbError("unknown", "dup", "23505", null))).toBe("duplicate");
  });

  it("is generic for anything unexpected, so the caller rethrows and it gets reported", () => {
    expect(afterErrorCode(new MaholDbError("unknown", "boom", "XX000", null))).toBe("generic");
    expect(afterErrorCode(new Error("network"))).toBe("generic");
    expect(afterErrorCode("text")).toBe("generic");
  });
});

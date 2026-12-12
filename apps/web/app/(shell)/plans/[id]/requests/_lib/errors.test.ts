import { MaholDbError } from "@mahol/db";
import { describe, expect, it } from "vitest";
import { requestErrorCode, requestErrorKey } from "./errors";

describe("requestErrorKey", () => {
  it("keeps the codes the catalog has words for", () => {
    for (const code of [
      "not_authenticated",
      "invalid_input",
      "plan_not_found",
      "member_not_found",
      "invalid_state",
      "plan_not_joinable",
      "plan_started",
      "member_not_eligible",
      "forbidden",
    ]) {
      expect(requestErrorKey(code)).toBe(code);
    }
  });

  it("falls back to the generic message", () => {
    expect(requestErrorKey("under_18")).toBe("generic");
    expect(requestErrorKey("generic")).toBe("generic");
  });
});

describe("requestErrorCode", () => {
  it("reads a database refusal's code and treats everything else as generic", () => {
    expect(requestErrorCode(new MaholDbError("plan_started", "plan_started", null, null))).toBe(
      "plan_started",
    );
    expect(requestErrorCode(new MaholDbError("unknown", "x", "XX000", null))).toBe("generic");
    expect(requestErrorCode(new Error("x"))).toBe("generic");
  });
});

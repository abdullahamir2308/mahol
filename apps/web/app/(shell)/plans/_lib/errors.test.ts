import { MaholDbError } from "@mahol/db";
import { describe, expect, it } from "vitest";
import { deleteErrorKey, errorCode, leaveErrorKey } from "./errors";

describe("leaveErrorKey", () => {
  it("keeps the codes the catalog has words for", () => {
    for (const code of [
      "not_authenticated",
      "invalid_input",
      "membership_not_found",
      "plan_not_found",
      "host_cannot_leave",
      "invalid_state",
    ]) {
      expect(leaveErrorKey(code)).toBe(code);
    }
  });

  it("everything else is the generic message", () => {
    expect(leaveErrorKey("forbidden")).toBe("generic");
    expect(leaveErrorKey("")).toBe("generic");
  });
});

describe("deleteErrorKey", () => {
  it("keeps sign-in and input errors, everything else is generic", () => {
    expect(deleteErrorKey("not_authenticated")).toBe("not_authenticated");
    expect(deleteErrorKey("invalid_input")).toBe("invalid_input");
    expect(deleteErrorKey("plan_not_found")).toBe("generic");
  });
});

describe("errorCode", () => {
  it("reads the code off a database refusal", () => {
    expect(errorCode(new MaholDbError("host_cannot_leave", "host_cannot_leave", null, null))).toBe(
      "host_cannot_leave",
    );
  });

  it("treats anything unexpected as generic, so it is rethrown and reported", () => {
    expect(errorCode(new Error("boom"))).toBe("generic");
    expect(errorCode(new MaholDbError("unknown", "boom", "XX000", null))).toBe("generic");
    expect(errorCode(null)).toBe("generic");
  });
});

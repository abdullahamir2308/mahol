import { MaholDbError } from "@mahol/db";
import { describe, expect, it } from "vitest";
import { PLAN_FORM_ERROR_CODES, planFailureFromDb } from "./errors";

const dbError = (
  code: ConstructorParameters<typeof MaholDbError>[0],
  sqlState: string | null = null,
) => new MaholDbError(code, code, sqlState, null);

describe("planFailureFromDb: crews", () => {
  it("treats a crew the host is not in like a plan that is not theirs", () => {
    expect(planFailureFromDb(dbError("crew_not_found"))).toEqual(
      planFailureFromDb(dbError("host_not_allowed")),
    );
  });
});

describe("planFailureFromDb", () => {
  it("puts guard errors on the field the host can fix", () => {
    expect(planFailureFromDb(dbError("starts_in_past"))).toEqual({
      status: "invalid",
      errors: { startsAt: "starts_in_past" },
    });
    expect(planFailureFromDb(dbError("audience_locked"))).toEqual({
      status: "invalid",
      errors: { audience: "audience_locked" },
    });
    expect(planFailureFromDb(dbError("capacity_below_taken"))).toEqual({
      status: "invalid",
      errors: { capacity: "capacity_below_taken" },
    });
    expect(planFailureFromDb(dbError("category_requires_women_only"))).toEqual({
      status: "invalid",
      errors: { audience: "audience_must_be_women_only" },
    });
  });

  it("maps 'not yours' and 'not there' to the same message", () => {
    expect(planFailureFromDb(dbError("plan_not_found"))).toEqual({
      status: "error",
      code: "plan_not_found",
    });
    expect(planFailureFromDb(dbError("forbidden"))).toEqual({
      status: "error",
      code: "plan_not_found",
    });
  });

  it("asks for sign-in when the session is gone", () => {
    expect(planFailureFromDb(dbError("not_authenticated"))).toEqual({
      status: "error",
      code: "not_authenticated",
    });
  });

  it("reads a row-level-security refusal on insert as 'not allowed'", () => {
    expect(planFailureFromDb(dbError("unknown", "42501"))).toEqual({
      status: "error",
      code: "not_allowed",
    });
  });

  it("reads host_not_allowed (publish or move re-checks the host rules) as 'not allowed'", () => {
    expect(planFailureFromDb(dbError("host_not_allowed", "42501"))).toEqual({
      status: "error",
      code: "not_allowed",
    });
  });

  it("everything else is a plain save failure", () => {
    expect(planFailureFromDb(dbError("unknown", "XX000"))).toEqual({
      status: "error",
      code: "save_failed",
    });
    expect(planFailureFromDb(dbError("invalid_status_transition"))).toEqual({
      status: "error",
      code: "save_failed",
    });
    expect(planFailureFromDb(new Error("boom"))).toEqual({ status: "error", code: "save_failed" });
    expect(planFailureFromDb("nope")).toEqual({ status: "error", code: "save_failed" });
  });

  it("only ever answers with codes the catalog has words for", () => {
    for (const code of ["not_allowed", "plan_not_found", "save_failed", "not_authenticated"]) {
      expect(PLAN_FORM_ERROR_CODES).toContain(code);
    }
  });
});

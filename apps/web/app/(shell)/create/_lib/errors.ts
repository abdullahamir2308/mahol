import type { PlanErrors } from "@mahol/core";
import { MaholDbError } from "@mahol/db";

/** Errors that belong to the whole form rather than one field (`create.errors.<code>`). */
export const PLAN_FORM_ERROR_CODES = [
  "not_allowed",
  "plan_not_found",
  "save_failed",
  "network",
  "not_authenticated",
] as const;

export type PlanFormErrorCode = (typeof PLAN_FORM_ERROR_CODES)[number];

export type PlanFailure =
  { status: "invalid"; errors: PlanErrors } | { status: "error"; code: PlanFormErrorCode };

/**
 * What a failed write means for the host. The rules in @mahol/core catch these first; this covers
 * the database refusing anyway (a race, or an out-of-date form), so the message still lands on the
 * right field in the right language.
 */
export function planFailureFromDb(error: unknown): PlanFailure {
  if (!(error instanceof MaholDbError)) return { status: "error", code: "save_failed" };
  switch (error.code) {
    case "starts_in_past":
      return { status: "invalid", errors: { startsAt: "starts_in_past" } };
    case "audience_locked":
      return { status: "invalid", errors: { audience: "audience_locked" } };
    case "capacity_below_taken":
      return { status: "invalid", errors: { capacity: "capacity_below_taken" } };
    case "category_requires_women_only":
      return { status: "invalid", errors: { audience: "audience_must_be_women_only" } };
    case "plan_not_found":
    case "forbidden":
      return { status: "error", code: "plan_not_found" };
    case "not_authenticated":
      return { status: "error", code: "not_authenticated" };
    case "crew_not_found":
    case "host_not_allowed":
      // Publishing a draft or moving a plan re-runs the host rules (18+, audience, live city and category).
      return { status: "error", code: "not_allowed" };
    case "unknown":
      // 42501 on an insert means a row-level security policy said no (can_host_plan): the audience
      // does not match the host's gender, the city or category is not live, or the account is inactive.
      return error.sqlState === "42501"
        ? { status: "error", code: "not_allowed" }
        : { status: "error", code: "save_failed" };
    default:
      return { status: "error", code: "save_failed" };
  }
}

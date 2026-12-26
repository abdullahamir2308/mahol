import { z } from "zod";
import { onboardingSchema } from "./onboarding";
import { profileLocaleSchema } from "./profile-basics";

/**
 * Accepting the terms, privacy policy and community guidelines (Phase 2.5, G4). The database holds
 * the current version (`get_legal_version`) and records the acceptance (`accept_legal_terms`,
 * `complete_onboarding`); these schemas check what the browser sends before it gets that far.
 * Error messages are stable codes; the web app maps them to `consent.errors.<code>` and
 * `onboarding.errors.<code>`.
 */

/** Same shape as the database check on `legal_document_sets.version` ("draft-1", "2027-01"). */
export const LEGAL_VERSION_PATTERN = /^[a-z0-9][a-z0-9.-]{0,31}$/;

/** The version the person was shown. A malformed one means the page is stale: show it again. */
export const legalVersionSchema = z
  .string({ error: "terms_outdated" })
  .regex(LEGAL_VERSION_PATTERN, { error: "terms_outdated" });

/** The one-time acceptance screen for people who already have an account (and for a new version). */
export const consentSchema = z.object({
  /** The unticked box: only `true` passes. */
  accepted: z.literal(true, { error: "terms_required" }),
  version: legalVersionSchema,
  locale: profileLocaleSchema,
});
export type ConsentInput = z.input<typeof consentSchema>;
export type ConsentField = keyof ConsentInput;

/**
 * Onboarding plus the two required boxes: "I live in Pakistan" (Phase 2.6: a soft limit, asked and not
 * stored) and the terms, with the version they were ticked against.
 */
export const onboardingSubmitSchema = onboardingSchema.extend({
  livesInPakistan: z.literal(true, { error: "pakistan_required" }),
  termsAccepted: z.literal(true, { error: "terms_required" }),
  legalVersion: legalVersionSchema,
});
export type OnboardingSubmitInput = z.input<typeof onboardingSubmitSchema>;
export type OnboardingSubmit = z.output<typeof onboardingSubmitSchema>;
export type OnboardingSubmitField = keyof OnboardingSubmitInput;

/** What `get_my_account_status` says, as the gate reads it. */
export const ACCOUNT_GATE_STATES = ["active", "suspended", "banned", "deleted"] as const;
export type AccountGateState = (typeof ACCOUNT_GATE_STATES)[number];

/** Where a signed-in person must go before any signed-in page. */
export type AccountGateRoute = "ok" | "account-status" | "account-deleted" | "consent";

/**
 * The gate (docs/phases/phase-2.5.md, G4): people who are not active see the account-status screen,
 * deleted accounts see the "deleted" page, and active people who haven't accepted the current version
 * accept it first. Status wins over terms: a paused person is told that, not asked to accept.
 * Anything unexpected counts as "not ok" (fail closed).
 */
export function accountGateRoute(status: {
  status: string;
  legalAccepted: boolean;
}): AccountGateRoute {
  switch (status.status) {
    case "active":
      return status.legalAccepted ? "ok" : "consent";
    case "deleted":
      return "account-deleted";
    default:
      return "account-status";
  }
}

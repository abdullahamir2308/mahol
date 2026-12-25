import { isUuid, type MaholClient, type PlanMemberRow } from "./client";
import { MaholDbError, toMaholDbError } from "./errors";

function invalid(detail: string): MaholDbError {
  return new MaholDbError("invalid_input", "invalid_input", "22023", detail);
}

function unwrap<T>(res: {
  data: T | null;
  error: { message: string; code?: string | null; details?: string | null } | null;
}): T {
  if (res.error) throw toMaholDbError(res.error);
  if (res.data === null) throw new MaholDbError("unknown", "Empty RPC response", null, null);
  return res.data;
}

/** Request a spot. Returns the membership: approved (open plan), requested (approval plan) or waitlisted. Idempotent. */
export async function joinPlan(client: MaholClient, planId: string): Promise<PlanMemberRow> {
  if (!isUuid(planId)) throw invalid("planId must be a uuid");
  return unwrap(await client.rpc("join_plan", { p_plan_id: planId }));
}

/** Host (or admin) approves or declines a `requested` membership. Declining promotes the waitlist. */
export async function decideRequest(
  client: MaholClient,
  memberId: string,
  approve: boolean,
): Promise<PlanMemberRow> {
  if (!isUuid(memberId)) throw invalid("memberId must be a uuid");
  return unwrap(await client.rpc("decide_request", { p_member_id: memberId, p_approve: approve }));
}

export const CANCEL_REASON_MAX = 500;

/** Leave a plan (requested/approved/waitlisted). A freed spot is filled from the waitlist. */
export async function cancelMembership(
  client: MaholClient,
  planId: string,
  reason?: string | null,
): Promise<PlanMemberRow> {
  if (!isUuid(planId)) throw invalid("planId must be a uuid");
  const trimmed = reason?.trim() ?? "";
  if (trimmed.length > CANCEL_REASON_MAX)
    throw invalid(`reason must be at most ${CANCEL_REASON_MAX} characters`);
  const args = trimmed ? { p_plan_id: planId, p_reason: trimmed } : { p_plan_id: planId };
  return unwrap(await client.rpc("cancel_membership", args));
}

/** Host (or admin) fills free spots from the waitlist, e.g. after raising capacity. Returns the number promoted. */
export async function promoteWaitlist(client: MaholClient, planId: string): Promise<number> {
  if (!isUuid(planId)) throw invalid("planId must be a uuid");
  return unwrap(await client.rpc("promote_waitlist", { p_plan_id: planId }));
}

export interface CompleteOnboardingArgs {
  firstName: string;
  lastInitial: string;
  gender: "male" | "female";
  isAdult: boolean;
  cityId: string;
  interestIds: readonly string[];
  locale: "en" | "ur";
  /**
   * The version of the terms and guidelines the person ticked (`getLegalVersion`). Recorded in the
   * same transaction; `legal_version_outdated` saves nothing.
   */
  legalVersion?: string;
}

/**
 * S3 onboarding for the signed-in user in one transaction (profile + interests). Validate with
 * `onboardingSchema` from @mahol/core first; the database checks the same rules again.
 * Errors: `under_18`, `gender_locked`, `invalid_input` (details = first_name | last_initial |
 * gender | city | interests | locale), `not_authenticated`, `account_inactive`.
 */
export async function completeOnboarding(
  client: MaholClient,
  args: CompleteOnboardingArgs,
): Promise<void> {
  const { error } = await client.rpc("complete_onboarding", {
    p_first_name: args.firstName,
    p_last_initial: args.lastInitial,
    p_gender: args.gender,
    p_is_adult: args.isAdult,
    p_city_id: args.cityId,
    p_interest_ids: [...args.interestIds],
    p_locale: args.locale,
    ...(args.legalVersion ? { p_legal_version: args.legalVersion } : {}),
  });
  if (error) throw toMaholDbError(error);
}

import type { MaholClient } from "./client";
import type { Json } from "./database.types";
import { MaholDbError, toMaholDbError } from "./errors";

/**
 * One-time SMS send allowance, the hourly limit on sends and the phone ban list (Phase 2.5, G1 and G3b;
 * supabase/migrations/20261226100000_p25_otp_gate_phone_blocks.sql, 20261226130000_p25_send_cap.sql). A refusal is a result
 * (`allowed: false` with a `reason`), not an exception; only bad arguments and database errors throw.
 */

export type OtpAllowanceReason = "ok" | "invalid_phone" | "unavailable";
export type OtpSendReason =
  | OtpAllowanceReason
  | "no_allowance"
  | "phone_change_not_supported"
  | "webhook_mismatch"
  /** app_settings.sms_sends_per_hour sends in the last hour; the allowance is used up all the same. */
  | "send_cap_reached"
  /** That setting is missing or out of range: nothing is sent until it is fixed. */
  | "send_cap_missing";

export interface OtpAllowanceResult {
  allowed: boolean;
  reason: OtpAllowanceReason;
  expires_at?: string;
}

export interface OtpSendDecision {
  /** Send exactly when this is true. Always false for a replay, whatever the first answer was. */
  allowed: boolean;
  /** For a replay: the reason of the first answer (so it can be "ok" while `allowed` is false). */
  reason: OtpSendReason;
  /** ISO country code for the log line; null when the number was refused before the allowance. */
  country: string | null;
  /** This webhook id was already answered; its message was sent, or refused, the first time. */
  replayed: boolean;
  /** Present and true when this send brought the last hour to 80% of the limit or more. */
  near_cap?: boolean;
}

function unwrap(res: {
  data: unknown;
  error: { message: string; code?: string | null; details?: string | null } | null;
}): unknown {
  if (res.error) throw toMaholDbError(res.error);
  if (typeof res.data !== "object" || res.data === null)
    throw new MaholDbError("unknown", "Empty RPC response", null, null);
  return res.data;
}

/** SERVICE ROLE, server only: call right before `signInWithOtp`. Send nothing unless `allowed`. */
export async function createOtpSendAllowance(
  serviceClient: MaholClient,
  phone: string,
): Promise<OtpAllowanceResult> {
  return unwrap(
    await serviceClient.rpc("create_otp_send_allowance", { p_phone: phone }),
  ) as OtpAllowanceResult;
}

/**
 * SERVICE ROLE, server only: the Send SMS hook, after it verified the webhook signature. Pass the
 * event's `user` object unchanged: the database reads the phone and any pending phone change from it.
 */
export async function consumeOtpSendAllowance(
  serviceClient: MaholClient,
  args: { user: object; webhookId: string },
): Promise<OtpSendDecision> {
  const decision = unwrap(
    await serviceClient.rpc("consume_otp_send_allowance", {
      p_user: args.user as Json,
      p_webhook_id: args.webhookId,
    }),
  ) as OtpSendDecision;
  return { ...decision, allowed: decision.allowed === true && decision.replayed === false };
}

/**
 * SERVICE ROLE, server only: may this number not create an account (ban list)? POST /auth/otp asks after
 * Turnstile and the rate limits, to tell the person; the Before User Created hook refuses such a number
 * in any case, without saying why. False for a number that still has an account that isn't deleted.
 */
export async function isPhoneBlockedForSignup(
  serviceClient: MaholClient,
  phone: string,
): Promise<boolean> {
  const result = unwrap(
    await serviceClient.rpc("check_phone_signup_block", { p_phone: phone }),
  ) as { blocked?: unknown };
  if (typeof result.blocked !== "boolean")
    throw new MaholDbError("unknown", "Unexpected RPC response", null, null);
  return result.blocked;
}

/** Admins only (own session, audited): lets a blocked number join again. False = wasn't blocked. */
export async function adminLiftPhoneBlock(
  client: MaholClient,
  phone: string,
  reason?: string | null,
): Promise<boolean> {
  const text = reason?.trim();
  const result = unwrap(
    await client.rpc("admin_lift_phone_block", {
      p_phone: phone,
      ...(text ? { p_reason: text } : {}),
    }),
  ) as { lifted?: unknown };
  return result.lifted === true;
}

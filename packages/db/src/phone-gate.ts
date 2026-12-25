import type { MaholClient } from "./client";
import { MaholDbError, toMaholDbError } from "./errors";

/**
 * One-time SMS send allowance and the phone ban list (Phase 2.5, G1;
 * supabase/migrations/20261226100000_p25_otp_gate_phone_blocks.sql). A refusal is a result
 * (`allowed: false` with a `reason`), not an exception; only bad arguments and database errors throw.
 */

export type OtpAllowanceReason = "ok" | "invalid_phone" | "unavailable";
export type OtpSendReason =
  OtpAllowanceReason | "no_allowance" | "phone_change_not_supported" | "webhook_mismatch";

export interface OtpAllowanceResult {
  allowed: boolean;
  reason: OtpAllowanceReason;
  expires_at?: string;
}

export interface OtpSendDecision {
  allowed: boolean;
  reason: OtpSendReason;
  /** ISO country code for the log line; null when the number was refused before the allowance. */
  country: string | null;
  /** This webhook id was already answered. Never send a second message for it. */
  replayed: boolean;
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

/** SERVICE ROLE, server only: the Send SMS hook, after it verified the webhook signature. */
export async function consumeOtpSendAllowance(
  serviceClient: MaholClient,
  args: { phone: string; newPhone?: string | null; webhookId: string },
): Promise<OtpSendDecision> {
  return unwrap(
    await serviceClient.rpc("consume_otp_send_allowance", {
      p_phone: args.phone,
      p_new_phone: args.newPhone ?? "",
      p_webhook_id: args.webhookId,
    }),
  ) as OtpSendDecision;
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

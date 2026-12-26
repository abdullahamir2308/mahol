import type { EmailSignupReason, EmailSignupReservation } from "./accounts";
import type { MaholClient } from "./client";
import type { Json } from "./database.types";
import { MaholDbError, toMaholDbError } from "./errors";

/**
 * Sign-in codes by e-mail (Phase 2.6, R8; supabase/migrations/20261227100000_p26_email_codes.sql): the
 * permission to send one, with the daily and monthly limit, and what the sign-in page may offer. A refusal
 * is a result, not an exception; only bad arguments and database errors throw.
 */

export type EmailCodeReason =
  | EmailSignupReason
  /** The day's codes are used up (for a new account: except those kept for people who have one). */
  | "daily_limit"
  | "monthly_limit"
  /** The Send Email hook hasn't run here with a real sender, or codes are switched off. */
  | "not_configured";

export interface EmailCodePermission extends Omit<EmailSignupReservation, "reason"> {
  reason: EmailCodeReason;
}

export interface EmailSendDecision {
  /** Send exactly when this is true and `replayed` is false. */
  allowed: boolean;
  reason: "ok" | "no_allowance" | "daily_limit" | "unavailable";
  locale?: "en" | "ur" | null;
  new_account?: boolean | null;
  /** This webhook id was already answered; its message was sent, or refused, the first time. */
  replayed: boolean;
}

export interface SignInOptions {
  /** Only invited people can create an account. */
  invite_only: boolean;
  /** Codes by e-mail can be sent here. Whether e-mail sign-in is on in Supabase Auth is a separate question. */
  email_codes: boolean;
}

function unwrap<T>(res: {
  data: unknown;
  error: { message: string; code?: string | null; details?: string | null } | null;
}): T {
  if (res.error) throw toMaholDbError(res.error);
  if (typeof res.data !== "object" || res.data === null)
    throw new MaholDbError("unknown", "Empty RPC response", null, null);
  return res.data as T;
}

/**
 * SERVICE ROLE, server only: after Turnstile and the request limits, right before `signInWithOtp`. Ask for a
 * code only when `allowed`. Includes `reserve_email_signup`, so call only this. `ip` is the visitor's.
 * `permitHash`: SHA-256 (hex) of the random value that goes to Auth in `emailRedirectTo` as `?permit=`.
 */
export async function requestEmailCode(
  serviceClient: MaholClient,
  args: { email: string; ip: string | null; locale: "en" | "ur"; permitHash: string },
): Promise<EmailCodePermission> {
  return unwrap<EmailCodePermission>(
    await serviceClient.rpc("request_email_code", {
      p_email: args.email,
      // NULL counts as one shared, unknown connection.
      p_connection: args.ip as string,
      p_permit_hash: args.permitHash,
      p_locale: args.locale,
    }),
  );
}

/** SERVICE ROLE, for the Send Email hook. `user` is the hook event's user object, unchanged. */
export async function consumeEmailSendAllowance(
  serviceClient: MaholClient,
  args: {
    user: unknown;
    action: string;
    webhookId: string;
    sender: string;
    /** SHA-256 (hex) of the `permit` in the event's `redirect_to`; null when it has none. */
    permitHash: string | null;
  },
): Promise<EmailSendDecision> {
  return unwrap<EmailSendDecision>(
    await serviceClient.rpc("consume_email_send_allowance", {
      p_user: args.user as Json,
      p_action: args.action,
      p_webhook_id: args.webhookId,
      p_sender: args.sender,
      p_permit_hash: args.permitHash as string,
    }),
  );
}

/** Anyone: what the sign-in page may offer. */
export async function getSignInOptions(client: MaholClient): Promise<SignInOptions> {
  return unwrap<SignInOptions>(await client.rpc("get_sign_in_options"));
}

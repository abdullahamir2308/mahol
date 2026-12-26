import type { MaholClient } from "./client";
import type { Database } from "./database.types";
import { MaholDbError, toMaholDbError } from "./errors";

/**
 * Accounts without a phone (Phase 2.6, R2; supabase/migrations/202612261[67]*_p26_*.sql): new e-mail
 * accounts, invites by e-mail, lifting a block, and whether a host needs a checked ID.
 */

type RpcResponse = {
  data: unknown;
  error: { message: string; code?: string | null; details?: string | null } | null;
};

function unwrap<T>(res: RpcResponse): T {
  if (res.error) throw toMaholDbError(res.error);
  if (typeof res.data !== "object" || res.data === null)
    throw new MaholDbError("unknown", "Empty RPC response", null, null);
  return res.data as T;
}

/**
 * What Supabase Auth answers when the sign-up hook refuses (`error.message`). Public: none of them says
 * that somebody is banned. `email_refused: no_allowance` must stay equal to the Send Email hook's refusal.
 */
export const SIGNUP_HOOK_MESSAGES = {
  closed: "signup_closed",
  limit: "signup_limit",
  emailNotAccepted: "email_not_accepted",
  invalidAccount: "invalid_account",
  notSupported: "signup_not_supported",
  unavailable: "signup_check_unavailable",
  emailRefused: "email_refused: no_allowance",
} as const;

export type EmailSignupReason =
  | "ok"
  /** A confirmed account has this address: send the code; nothing was counted. */
  | "existing_account"
  | "invalid_email"
  /** A throw-away e-mail service. */
  | "email_not_accepted"
  /** On the ban list. Only our own server learns this. */
  | "blocked"
  /** Sign-up is by invite, and this address has none. */
  | "signup_closed"
  /** The project's new accounts for this hour are used up. */
  | "signup_limit"
  /** The e-mail accounts for this hour, or for this mailbox today (3), are used up; Google may still work. */
  | "email_limit"
  /** Too many new accounts from this connection in the last hour. */
  | "connection_limit"
  /** The hash key or the settings are missing: no new accounts until that is fixed. */
  | "unavailable";

export interface EmailSignupReservation {
  /** Ask Supabase Auth for a code only when this is true. */
  allowed: boolean;
  /** False only for an existing, confirmed account. */
  new_account: boolean;
  reason: EmailSignupReason;
}

/**
 * SERVICE ROLE, server only: call after Turnstile and the request limits, right before `signInWithOtp`.
 * Without it the sign-up hook refuses a new e-mail account. A new address takes one place in the hourly
 * limits and may be used for two minutes; asking again within the hour is free. `ip` is the visitor's.
 * For a code by e-mail use `requestEmailCode` (email-codes.ts): it checks the day's limit and calls this.
 */
export async function reserveEmailSignup(
  serviceClient: MaholClient,
  email: string,
  ip: string | null,
): Promise<EmailSignupReservation> {
  return unwrap<EmailSignupReservation>(
    await serviceClient.rpc("reserve_email_signup", {
      p_email: email,
      // NULL counts as one shared, unknown connection.
      p_connection: ip as string,
    }),
  );
}

export type EmailInviteResult = "added" | "already_invited" | "invalid" | "not_accepted";

/** Admins only (own session, audited): 1..200 addresses; one answer per address, in the same order. */
export async function adminAddEmailInvites(
  client: MaholClient,
  emails: string[],
): Promise<EmailInviteResult[]> {
  const rows = unwrap<{ entry: number; result: EmailInviteResult }[]>(
    await client.rpc("admin_add_email_invites", { p_emails: emails }),
  );
  return [...rows].sort((a, b) => a.entry - b.entry).map((row) => row.result);
}

export interface EmailInvite {
  id: string;
  /** "a***n@gmail.com". The full address never leaves the database. */
  email_hint: string;
  invited_by: string | null;
  created_at: string;
  /** An account with this address exists. */
  joined: boolean;
  /** When it is deleted if nobody joins with it (90 days). Null once somebody has. */
  expires_at: string | null;
}

/** Admins only, newest first. `email` finds one exact address; `before` is the last row of the page before. */
export async function adminListEmailInvites(
  client: MaholClient,
  args: {
    email?: string | null;
    limit?: number;
    before?: Pick<EmailInvite, "id" | "created_at"> | null;
  } = {},
): Promise<EmailInvite[]> {
  return unwrap<EmailInvite[]>(
    await client.rpc("admin_list_email_invites", {
      ...(args.email ? { p_email: args.email } : {}),
      ...(args.limit ? { p_limit: args.limit } : {}),
      ...(args.before ? { p_before: args.before.created_at, p_before_id: args.before.id } : {}),
    }),
  );
}

/** Admins only (audited). False: there was no such invite. An existing account stays. */
export async function adminRemoveEmailInvite(
  client: MaholClient,
  inviteId: string,
): Promise<boolean> {
  return unwrap<{ removed: boolean }>(
    await client.rpc("admin_remove_email_invite", { p_invite_id: inviteId }),
  ).removed;
}

/**
 * Admins only (audited): lets a blocked address join again, and the Google account that was blocked with
 * it. A phone stays blocked (`adminLiftPhoneBlock`). False = wasn't blocked.
 */
export async function adminLiftEmailBlock(
  client: MaholClient,
  email: string,
  reason?: string | null,
): Promise<boolean> {
  const text = reason?.trim();
  return unwrap<{ lifted: boolean }>(
    await client.rpc("admin_lift_email_block", {
      p_email: email,
      ...(text ? { p_reason: text } : {}),
    }),
  ).lifted;
}

export interface LinkedAccount {
  id: string;
  first_name: string | null;
  last_initial: string | null;
  role: Database["public"]["Enums"]["user_role"];
  status: Database["public"]["Enums"]["account_status"];
  created_at: string;
  /** "a***n@gmail.com", as in the user search. */
  email_hint: string | null;
}

/**
 * Moderators and admins: the other live accounts on this person's mailbox (Gmail dots, "+" parts and equal
 * domains such as me.com and icloud.com ignored). At most 50, newest first.
 */
export async function adminLinkedAccounts(
  client: MaholClient,
  userId: string,
): Promise<LinkedAccount[]> {
  return unwrap<LinkedAccount[]>(await client.rpc("admin_linked_accounts", { p_user_id: userId }));
}

/**
 * Moderators and admins (audited): bans a person and the chosen accounts on the same mailbox, all or
 * nothing. With `reportId` it also closes that report as a ban. Returns how many of the others it banned.
 */
export async function adminBanWithLinked(
  client: MaholClient,
  args: { userId: string; linkedIds: string[]; reason?: string | null; reportId?: string | null },
): Promise<number> {
  return unwrap<{ banned_linked: number }>(
    await client.rpc("admin_ban_with_linked", {
      p_user_id: args.userId,
      p_linked_ids: args.linkedIds,
      ...(args.reason ? { p_reason: args.reason } : {}),
      ...(args.reportId ? { p_report_id: args.reportId } : {}),
    }),
  ).banned_linked;
}

export interface HostingStatus {
  /** The setting "hosts need a checked ID" (app_settings.hosts_need_checked_id). */
  needs_checked_id: boolean;
  /** This person's ID was checked. */
  checked: boolean;
}

/** The signed-in person. When a check is needed and missing, publishing fails with `host_check_required`. */
export async function getMyHostingStatus(client: MaholClient): Promise<HostingStatus> {
  return unwrap<HostingStatus>(await client.rpc("get_my_hosting_status"));
}

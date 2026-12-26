import { isUuid, type MaholClient, type TableRow } from "./client";
import type { Database } from "./database.types";
import { MaholDbError, toMaholDbError } from "./errors";

/**
 * Wrappers for the Phase 2 RPCs (supabase/migrations/20261219*_p2_*.sql). Every one runs as the
 * signed-in user; never call them with the service-role key from client code. Errors are mapped to
 * `MaholDbError.code` (see errors.ts). Limits enforced by the database answer `rate_limited`.
 */

type Fns = Database["public"]["Functions"];
export type ReportTarget = Database["public"]["Enums"]["report_target"];
export type AccountStatus = Database["public"]["Enums"]["account_status"];
export type UserRole = Database["public"]["Enums"]["user_role"];
export type PushKind = Database["public"]["Enums"]["push_kind"];
export type CrewRow = TableRow<"crews">;
export type ReportRow = TableRow<"reports">;
export type HostVerificationRow = TableRow<"host_verifications">;
export type PushSubscriptionRow = TableRow<"push_subscriptions">;
export type FamilyLinkCreated = Fns["create_family_link"]["Returns"][number];
export type FamilyLinkView = Fns["resolve_family_link"]["Returns"][number];

export const REPORT_REASONS = [
  "harassment",
  "spam",
  "inappropriate",
  "dating_or_solicitation",
  "safety",
  "fake_profile",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const MODERATION_ACTIONS = ["dismiss", "warn", "hide_content", "suspend", "ban"] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

/** Family share tokens: 32 random bytes, base64url, no padding. */
export const FAMILY_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function invalid(detail: string): MaholDbError {
  return new MaholDbError("invalid_input", "invalid_input", "22023", detail);
}

function requireUuid(value: string, name: string): void {
  if (!isUuid(value)) throw invalid(`${name} must be a uuid`);
}

function unwrap<T>(res: {
  data: T | null;
  error: { message: string; code?: string | null; details?: string | null } | null;
}): T {
  if (res.error) throw toMaholDbError(res.error);
  if (res.data === null) throw new MaholDbError("unknown", "Empty RPC response", null, null);
  return res.data;
}

function optionalText(
  value: string | null | undefined,
  max: number,
  name: string,
): string | undefined {
  const trimmed = value?.trim() ?? "";
  if (trimmed.length > max) throw invalid(`${name} must be at most ${max} characters`);
  return trimmed || undefined;
}

// --- Day of and after the plan (W2.4) ----------------------------------------------------------

/** "Confirm you're coming" for an approved member before the start. */
export async function confirmPlan(client: MaholClient, planId: string) {
  requireUuid(planId, "planId");
  return unwrap(await client.rpc("confirm_plan", { p_plan_id: planId }));
}

/** Host (or admin) marks approved members as attended or no-show; returns how many were marked. */
export async function markAttendance(
  client: MaholClient,
  planId: string,
  userIds: readonly string[],
  attended: boolean,
): Promise<number> {
  requireUuid(planId, "planId");
  const ids = [...new Set(userIds)];
  if (ids.length < 1 || ids.length > 200) throw invalid("userIds must have 1..200 ids");
  for (const id of ids) requireUuid(id, "userIds[]");
  return unwrap(
    await client.rpc("mark_attendance", {
      p_plan_id: planId,
      p_user_ids: ids,
      p_attended: attended,
    }),
  );
}

/** "Play again with this group?": one crew per plan; a second call returns the same crew. */
export async function createCrewFromPlan(
  client: MaholClient,
  planId: string,
  name?: string | null,
): Promise<CrewRow> {
  requireUuid(planId, "planId");
  const trimmed = optionalText(name, 60, "name");
  const args = trimmed ? { p_plan_id: planId, p_name: trimmed } : { p_plan_id: planId };
  return unwrap(await client.rpc("create_crew_from_plan", args));
}

// --- Safety (W2.5) ------------------------------------------------------------------------------

export async function blockUser(client: MaholClient, userId: string): Promise<void> {
  requireUuid(userId, "userId");
  unwrap(await client.rpc("block_user", { p_user_id: userId }));
}

export async function unblockUser(client: MaholClient, userId: string): Promise<boolean> {
  requireUuid(userId, "userId");
  return unwrap(await client.rpc("unblock_user", { p_user_id: userId }));
}

export interface BlockedPerson {
  userId: string;
  /** First name + last initial ("Ayesha R."); null when privacy rules hide it from the caller. */
  displayName: string | null;
  /** Storage path of the photo when photo_visibility lets the caller see it; otherwise null. */
  avatarPath: string | null;
  blockedAt: string;
}

/**
 * The caller's own blocks, newest first (at most 500). Only the blocker sees them; names and
 * photos follow the public_profiles rules (null for hide_from_men profiles when the caller isn't a
 * woman, and for banned, suspended or deleted accounts), but the row is always there to unblock.
 */
export async function listMyBlocks(client: MaholClient): Promise<BlockedPerson[]> {
  const rows = unwrap(await client.rpc("list_my_blocks"));
  return rows.map((row) => ({
    userId: row.blocked_id,
    displayName: (row.display_name as string | null) ?? null,
    avatarPath: (row.avatar_path as string | null) ?? null,
    blockedAt: row.blocked_at,
  }));
}

export async function reportContent(
  client: MaholClient,
  target: { type: ReportTarget; id: string },
  reason: ReportReason,
  details?: string | null,
): Promise<ReportRow> {
  requireUuid(target.id, "target.id");
  if (!(REPORT_REASONS as readonly string[]).includes(reason)) throw invalid("reason");
  const text = optionalText(details, 1000, "details");
  return unwrap(
    await client.rpc("report_content", {
      p_target_type: target.type,
      p_target_id: target.id,
      p_reason: reason,
      ...(text ? { p_details: text } : {}),
    }),
  );
}

/** Creates a family share link. The token is returned only here; build the URL from it. */
export async function createFamilyLink(
  client: MaholClient,
  planId: string,
): Promise<FamilyLinkCreated> {
  requireUuid(planId, "planId");
  const rows = unwrap(await client.rpc("create_family_link", { p_plan_id: planId }));
  const row = rows[0];
  if (!row) throw new MaholDbError("unknown", "Empty RPC response", null, null);
  return row;
}

export async function revokeFamilyLink(client: MaholClient, linkId: string): Promise<void> {
  requireUuid(linkId, "linkId");
  unwrap(await client.rpc("revoke_family_link", { p_link_id: linkId }));
}

/**
 * S15: resolves a family link (works logged out). `null` for malformed, unknown, expired, revoked
 * or no-longer-valid links; the page shows "This link isn't available".
 */
export async function resolveFamilyLink(
  client: MaholClient,
  token: string,
): Promise<FamilyLinkView | null> {
  if (!FAMILY_TOKEN_RE.test(token)) return null;
  const rows = unwrap(await client.rpc("resolve_family_link", { p_token: token }));
  return rows[0] ?? null;
}

/** Submit uploaded verification files (paths in the host-verifications bucket, own folder). */
export async function submitHostVerification(
  client: MaholClient,
  paths: { cnicFront: string; cnicBack: string; selfie: string },
): Promise<HostVerificationRow> {
  return unwrap(
    await client.rpc("submit_host_verification", {
      p_cnic_front_path: paths.cnicFront,
      p_cnic_back_path: paths.cnicBack,
      p_selfie_path: paths.selfie,
    }),
  );
}

// --- Notifications (W2.2) -----------------------------------------------------------------------

export async function registerPushSubscription(
  client: MaholClient,
  sub: {
    kind: PushKind;
    endpoint: string;
    p256dh?: string | null;
    auth?: string | null;
    userAgent?: string | null;
  },
): Promise<PushSubscriptionRow> {
  return unwrap(
    await client.rpc("register_push_subscription", {
      p_kind: sub.kind,
      p_endpoint: sub.endpoint,
      ...(sub.p256dh ? { p_p256dh: sub.p256dh } : {}),
      ...(sub.auth ? { p_auth: sub.auth } : {}),
      ...(sub.userAgent ? { p_user_agent: sub.userAgent.slice(0, 512) } : {}),
    }),
  );
}

/**
 * Shared device: takes over an endpoint for the signed-in account (kind inferred from the
 * endpoint). A Web Push endpoint moves only with its own keys (`endpoint_taken` otherwise).
 */
export async function claimPushSubscription(
  client: MaholClient,
  sub: {
    endpoint: string;
    p256dh?: string | null;
    auth?: string | null;
    userAgent?: string | null;
  },
): Promise<PushSubscriptionRow> {
  return unwrap(
    await client.rpc("claim_push_subscription", {
      p_endpoint: sub.endpoint,
      ...(sub.p256dh ? { p_p256dh: sub.p256dh } : {}),
      ...(sub.auth ? { p_auth: sub.auth } : {}),
      ...(sub.userAgent ? { p_user_agent: sub.userAgent.slice(0, 512) } : {}),
    }),
  );
}

// --- Moderation (W2.6; moderators/admins, every call is audited) --------------------------------

export async function moderateReport(
  client: MaholClient,
  reportId: string,
  action: ModerationAction,
  note?: string | null,
): Promise<ReportRow> {
  requireUuid(reportId, "reportId");
  if (!(MODERATION_ACTIONS as readonly string[]).includes(action)) throw invalid("action");
  const text = optionalText(note, 1000, "note");
  return unwrap(
    await client.rpc("moderate_report", {
      p_report_id: reportId,
      p_action: action,
      ...(text ? { p_note: text } : {}),
    }),
  );
}

export async function decideHostVerification(
  client: MaholClient,
  verificationId: string,
  approve: boolean,
  reason?: string | null,
): Promise<HostVerificationRow> {
  requireUuid(verificationId, "verificationId");
  const text = optionalText(reason, 500, "reason");
  if (!approve && !text) throw invalid("reason is required to reject");
  return unwrap(
    await client.rpc("decide_host_verification", {
      p_verification_id: verificationId,
      p_approve: approve,
      ...(text ? { p_reason: text } : {}),
    }),
  );
}

export async function setUserStatus(
  client: MaholClient,
  userId: string,
  status: AccountStatus,
  reason?: string | null,
): Promise<void> {
  requireUuid(userId, "userId");
  const text = optionalText(reason, 1000, "reason");
  const { error } = await client.rpc("set_user_status", {
    p_user_id: userId,
    p_status: status,
    ...(text ? { p_reason: text } : {}),
  });
  if (error) throw toMaholDbError(error);
}

export async function setUserRole(
  client: MaholClient,
  userId: string,
  role: UserRole,
): Promise<void> {
  requireUuid(userId, "userId");
  const { error } = await client.rpc("set_user_role", { p_user_id: userId, p_role: role });
  if (error) throw toMaholDbError(error);
}

export async function hideMessage(
  client: MaholClient,
  messageId: string,
  hidden = true,
  reason?: string | null,
): Promise<void> {
  requireUuid(messageId, "messageId");
  const text = optionalText(reason, 1000, "reason");
  const { error } = await client.rpc("hide_message", {
    p_message_id: messageId,
    p_hidden: hidden,
    ...(text ? { p_reason: text } : {}),
  });
  if (error) throw toMaholDbError(error);
}

// ------------------------------------------------------------------------------------------------
// Data rights (W2.8, supabase/migrations/20261221100200_w28_security_fixes.sql)
// ------------------------------------------------------------------------------------------------

export interface DeleteMyAccountResult {
  /** True when the account was already soft-deleted (or is gone): the call changed nothing. */
  alreadyDeleted: boolean;
  deletedAt: string | null;
  membershipsCancelled: number;
  plansCancelled: number;
  familyLinksRevoked: number;
  pushSubscriptionsRemoved: number;
  messagesAnonymised: number;
}

/**
 * Soft-deletes the signed-in user's own account: leaves plans that haven't ended (no reliability
 * penalty), cancels hosted plans that haven't started, revokes family links, removes push
 * subscriptions and anonymises their chat messages. Idempotent.
 *
 * Call it with the USER's session. When it resolves, the server (never the browser) must call
 * `auth.admin.deleteUser(userId)` with the service role, then sign the user out. The auth delete
 * cascades the profile and its rows; a retry of this function after a failed auth delete is safe.
 */
export async function deleteMyAccount(client: MaholClient): Promise<DeleteMyAccountResult> {
  const raw = unwrap(await client.rpc("delete_my_account")) as Record<string, unknown>;
  const num = (key: string): number => (typeof raw[key] === "number" ? (raw[key] as number) : 0);
  return {
    alreadyDeleted: raw.already_deleted === true,
    deletedAt: typeof raw.deleted_at === "string" ? raw.deleted_at : null,
    membershipsCancelled: num("memberships_cancelled"),
    plansCancelled: num("plans_cancelled"),
    familyLinksRevoked: num("family_links_revoked"),
    pushSubscriptionsRemoved: num("push_subscriptions_removed"),
    messagesAnonymised: num("messages_anonymised"),
  };
}

/** The document export_my_data() returns (snake_case, as stored). */
export interface MyDataExport {
  exported_at: string;
  profile: Record<string, unknown> & { id: string; phone: string | null; interests: string[] };
  memberships: Record<string, unknown>[];
  messages: { id: string; plan_id: string; body: string; created_at: string; hidden: boolean }[];
  ratings: { plan_id: string; score: number; comment: string | null; created_at: string }[];
  follows: { following: { user_id: string; created_at: string }[]; followers_count: number };
  blocks: { user_id: string; created_at: string }[];
  reports: Record<string, unknown>[];
  /** Versions of the legal documents this person accepted (Phase 2.5). */
  legal_acceptances?: { version: string; locale: string; accepted_at: string }[];
  /** The invite they joined with: their own address or number (Phase 2.6). */
  invites?: { kind: "email" | "phone"; value: string; created_at: string }[];
}

/**
 * The signed-in user's own data (profile, memberships, messages, ratings, follows, blocks they made,
 * reports they filed) as one JSON document for a download. `account_inactive` after deletion.
 */
export async function exportMyData(client: MaholClient): Promise<MyDataExport> {
  return unwrap(await client.rpc("export_my_data")) as unknown as MyDataExport;
}

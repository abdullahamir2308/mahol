import {
  computeSlaSummary,
  isCityRegion,
  type CityRegion,
  type ReportStatusFilter,
  type ReportTargetType,
  type ReportTiming,
  type SignupLimits,
  type SlaSummary,
} from "@mahol/core";
import { adminEvidenceStatus, toMaholDbError, type Database, type MaholClient } from "@mahol/db";
import { AUDIT_PAGE_SIZE, REPORTS_PAGE_SIZE, type AuditGroup } from "./constants";
import { chunk, distinct, pageOf, personName } from "./format";
import { searchPlans, searchUsers, type PlanSearchRow, type UserSearchRow } from "./rpc";

/**
 * Read paths of the admin console. Every query runs as the signed-in staff member: the moderation
 * tables are readable by moderators through RLS, and profiles and plans (which RLS keeps from
 * moderators) come through `admin_search_users` / `admin_search_plans`, which check the role.
 */

const DAY_MS = 86_400_000;
const PAGE = 1000; // PostgREST max_rows

function fail(error: { message: string; code?: string | null; details?: string | null }): never {
  throw toMaholDbError(error);
}

// ---------------------------------------------------------------------------------------------
// People, plans and messages behind ids
// ---------------------------------------------------------------------------------------------

export type Person = UserSearchRow & { name: string | null };

export async function loadPeople(
  client: MaholClient,
  ids: readonly (string | null | undefined)[],
): Promise<Map<string, Person>> {
  const wanted = distinct(ids);
  const out = new Map<string, Person>();
  for (const part of chunk(wanted, 200)) {
    const rows = await searchUsers(client, { ids: part, limit: 200 });
    for (const row of rows) out.set(row.id, { ...row, name: personName(row) });
  }
  return out;
}

export async function loadPlans(
  client: MaholClient,
  ids: readonly (string | null | undefined)[],
): Promise<Map<string, PlanSearchRow>> {
  const wanted = distinct(ids);
  const out = new Map<string, PlanSearchRow>();
  for (const part of chunk(wanted, 200)) {
    for (const row of await searchPlans(client, { ids: part, limit: 200 })) out.set(row.id, row);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------------------------

export interface MessageTarget {
  id: string;
  planId: string;
  senderId: string | null;
  body: string;
  hidden: boolean;
  flagReason: string | null;
}

export interface ReportView {
  id: string;
  status: ReportStatusFilter;
  reason: string;
  details: string | null;
  targetType: ReportTargetType;
  targetId: string;
  createdAt: string;
  handledAt: string | null;
  resolutionAction: string | null;
  resolutionNote: string | null;
  /** null for system reports (the keyword filter). */
  reporter: Person | null;
  handledBy: Person | null;
  targetUser: Person | null;
  targetPlan: PlanSearchRow | null;
  targetMessage: MessageTarget | null;
  /** The person an account action would hit: the user, the plan's host or the message's sender. */
  offender: Person | null;
  /** The reported person deleted their account: nobody is left to warn or suspend (only "ban" the number). */
  accountDeleted: boolean;
  /**
   * The reported thing is no longer there as it was (the account was deleted, or the plan or message
   * is gone): a kept copy may exist (`admin_view_evidence`, Phase 2.5).
   */
  targetGone: boolean;
  /** Open reports: the kept copy is still there. It goes after 30 days at most, also while a report is open. */
  copyKept: boolean;
}

export async function loadReports(
  client: MaholClient,
  status: ReportStatusFilter,
  before?: string,
): Promise<{ items: ReportView[]; hasMore: boolean }> {
  const open = status === "open";
  const { data, error } = await client.rpc("list_reports", {
    p_status: status,
    p_limit: open ? 200 : REPORTS_PAGE_SIZE + 1,
    ...(before ? { p_before: before } : {}),
  });
  if (error) fail(error);
  const page = open ? { items: data, hasMore: false } : pageOf(data, REPORTS_PAGE_SIZE);
  // The open queue is worked oldest first: that is the one closest to its SLA.
  const reports = open
    ? [...page.items].sort((a, b) => a.created_at.localeCompare(b.created_at))
    : page.items;

  const userTargets = reports.filter((r) => r.target_type === "user").map((r) => r.target_id);
  const planTargets = reports.filter((r) => r.target_type === "plan").map((r) => r.target_id);
  const messageIds = reports.filter((r) => r.target_type === "message").map((r) => r.target_id);

  const messages = new Map<string, MessageTarget>();
  for (const part of chunk(distinct(messageIds), 100)) {
    // Moderators can read a message only while a report or a flag keeps it under review (RLS).
    const res = await client
      .from("messages")
      .select("id, plan_id, sender_id, body, hidden_at, flag_reason")
      .in("id", part);
    if (res.error) fail(res.error);
    for (const m of res.data) {
      messages.set(m.id, {
        id: m.id,
        planId: m.plan_id,
        senderId: m.sender_id,
        body: m.body,
        hidden: m.hidden_at !== null,
        flagReason: m.flag_reason,
      });
    }
  }
  const plans = await loadPlans(client, [
    ...planTargets,
    ...[...messages.values()].map((m) => m.planId),
  ]);
  const people = await loadPeople(client, [
    ...reports.flatMap((r) => [r.reporter_id, r.handled_by]),
    ...userTargets,
    ...[...plans.values()].map((p) => p.host_id),
    ...[...messages.values()].map((m) => m.senderId),
  ]);

  const kept = open
    ? await adminEvidenceStatus(
        client,
        reports.map((r) => r.id),
      )
    : new Set<string>();

  const items = reports.map((r): ReportView => {
    const targetMessage = r.target_type === "message" ? (messages.get(r.target_id) ?? null) : null;
    // For a message report this is the plan whose chat the message was posted in.
    const targetPlan =
      r.target_type === "plan"
        ? (plans.get(r.target_id) ?? null)
        : targetMessage
          ? (plans.get(targetMessage.planId) ?? null)
          : null;
    const targetUser = r.target_type === "user" ? (people.get(r.target_id) ?? null) : null;
    const offenderId =
      r.target_type === "user"
        ? r.target_id
        : r.target_type === "plan"
          ? (targetPlan?.host_id ?? null)
          : (targetMessage?.senderId ?? null);
    const offender = offenderId ? (people.get(offenderId) ?? null) : null;
    // Nobody is left to warn or suspend: the person deleted their account (the profile is soft-deleted
    // or gone, or the message's author was cleared).
    const accountDeleted =
      r.target_type === "user"
        ? !targetUser || targetUser.deleted_at !== null
        : r.target_type === "message" && targetMessage !== null && targetMessage.senderId === null
          ? true
          : offender !== null && offender.deleted_at !== null;
    const targetGone =
      accountDeleted ||
      (r.target_type === "plan" ? !targetPlan : r.target_type === "message" && !targetMessage);
    return {
      id: r.id,
      status: r.status,
      reason: r.reason,
      details: r.details,
      targetType: r.target_type,
      targetId: r.target_id,
      createdAt: r.created_at,
      handledAt: r.handled_at,
      resolutionAction: r.resolution_action,
      resolutionNote: r.resolution_note,
      reporter: r.reporter_id ? (people.get(r.reporter_id) ?? null) : null,
      handledBy: r.handled_by ? (people.get(r.handled_by) ?? null) : null,
      targetUser,
      targetPlan,
      targetMessage,
      offender,
      accountDeleted,
      targetGone,
      copyKept: kept.has(r.id),
    };
  });
  return { items, hasMore: page.hasMore };
}

/** Every page of a PostgREST query (the API returns at most 1000 rows at a time), up to `maxPages`. */
async function fetchAll<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{
    data: T[] | null;
    error: { message: string; code?: string | null; details?: string | null } | null;
  }>,
  maxPages = 10,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < maxPages; i++) {
    const { data, error } = await page(i * PAGE, i * PAGE + PAGE - 1);
    if (error) fail(error);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

/** Everything the SLA numbers need: all open reports plus every report filed in the last 30 days. */
export async function loadSlaSummary(
  client: MaholClient,
  now: Date = new Date(),
): Promise<SlaSummary> {
  const since = new Date(now.getTime() - 30 * DAY_MS).toISOString();
  const open = await fetchAll<ReportTiming>((from, to) =>
    client
      .from("reports")
      .select("status, created_at, handled_at")
      .eq("status", "open")
      .order("created_at", { ascending: true })
      .range(from, to),
  );
  const recent = await fetchAll<ReportTiming>((from, to) =>
    client
      .from("reports")
      .select("status, created_at, handled_at")
      .neq("status", "open")
      .gte("created_at", since)
      .order("created_at", { ascending: true })
      .range(from, to),
  );
  return computeSlaSummary([...open, ...recent], now);
}

// ---------------------------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------------------------

export interface AuditView {
  id: string;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  actor: Person | null;
}

export async function loadAuditLog(
  client: MaholClient,
  filter: { group?: AuditGroup; before?: { createdAt: string; id: string } },
): Promise<{ items: AuditView[]; hasMore: boolean }> {
  let query = client
    .from("audit_log")
    .select("id, actor_id, action, target_type, target_id, metadata, created_at")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(AUDIT_PAGE_SIZE + 1);
  if (filter.group) query = query.like("action", `${filter.group}.%`);
  // Entries written in one transaction share a timestamp, so the cursor is (created_at, id).
  if (filter.before) {
    const { createdAt, id } = filter.before;
    query = query.or(`created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.lt.${id})`);
  }
  const { data, error } = await query;
  if (error) fail(error);
  const page = pageOf(data, AUDIT_PAGE_SIZE);
  const people = await loadPeople(
    client,
    page.items.map((r) => r.actor_id),
  );
  return {
    hasMore: page.hasMore,
    items: page.items.map((r) => ({
      id: r.id,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      metadata:
        r.metadata && typeof r.metadata === "object" && !Array.isArray(r.metadata)
          ? (r.metadata as Record<string, unknown>)
          : {},
      createdAt: r.created_at,
      actor: r.actor_id ? (people.get(r.actor_id) ?? null) : null,
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Host verifications
// ---------------------------------------------------------------------------------------------

export type VerificationFilter = Database["public"]["Enums"]["verification_status"];

export interface VerificationView {
  id: string;
  status: VerificationFilter;
  createdAt: string;
  reviewedAt: string | null;
  rejectReason: string | null;
  filesPurged: boolean;
  applicant: Person | null;
  reviewer: Person | null;
  /**
   * True for a pending request whose three files are still stored. The documents themselves are not
   * loaded with the list: a moderator opens them one request at a time (`viewVerificationAction`), which
   * is audited, and only then are signed URLs made.
   */
  canViewDocuments: boolean;
}

export async function loadVerifications(
  client: MaholClient,
  status: VerificationFilter,
): Promise<VerificationView[]> {
  const { data, error } = await client
    .from("host_verifications")
    .select(
      "id, user_id, status, cnic_front_path, cnic_back_path, selfie_path, reviewed_by, reviewed_at, reject_reason, files_purged_at, created_at",
    )
    .eq("status", status)
    .order("created_at", { ascending: status === "pending" })
    .limit(50);
  if (error) fail(error);
  const people = await loadPeople(
    client,
    data.flatMap((r) => [r.user_id, r.reviewed_by]),
  );

  const out: VerificationView[] = [];
  for (const row of data) {
    const canViewDocuments =
      status === "pending" &&
      row.files_purged_at === null &&
      row.cnic_front_path !== null &&
      row.cnic_back_path !== null &&
      row.selfie_path !== null;
    out.push({
      id: row.id,
      status: row.status,
      createdAt: row.created_at,
      reviewedAt: row.reviewed_at,
      rejectReason: row.reject_reason,
      filesPurged: row.files_purged_at !== null,
      applicant: people.get(row.user_id) ?? null,
      reviewer: row.reviewed_by ? (people.get(row.reviewed_by) ?? null) : null,
      canViewDocuments,
    });
  }
  return out;
}

export async function countPendingVerifications(client: MaholClient): Promise<number> {
  const { count, error } = await client
    .from("host_verifications")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending");
  if (error) fail(error);
  return count ?? 0;
}

// ---------------------------------------------------------------------------------------------
// Settings: cities, categories, rate limits
// ---------------------------------------------------------------------------------------------

export interface LiveRow {
  id: string;
  slug: string;
  nameEn: string;
  nameUr: string;
  isLive: boolean;
}

/** A city as admins see it: every city, open or closed. */
export interface AdminCityRow extends LiveRow {
  region: CityRegion | null;
  aliases: string[];
  isFocus: boolean;
}

export async function loadCities(client: MaholClient): Promise<AdminCityRow[]> {
  const { data, error } = await client
    .from("cities")
    .select("id, slug, name_en, name_ur, is_live, region, aliases, is_focus")
    .order("name_en");
  if (error) fail(error);
  return data.map((r) => ({
    id: r.id,
    slug: r.slug,
    nameEn: r.name_en,
    nameUr: r.name_ur,
    isLive: r.is_live,
    region: isCityRegion(r.region) ? r.region : null,
    aliases: r.aliases,
    isFocus: r.is_focus,
  }));
}

export async function loadCategories(client: MaholClient): Promise<LiveRow[]> {
  const { data, error } = await client
    .from("categories")
    .select("id, slug, name_en, name_ur, is_live, sort")
    .order("sort");
  if (error) fail(error);
  return data.map((r) => ({
    id: r.id,
    slug: r.slug,
    nameEn: r.name_en,
    nameUr: r.name_ur,
    isLive: r.is_live,
  }));
}

/**
 * Whether banning a person who deleted their account also bans the live account that uses the same
 * number (`app_settings.ban_linked_accounts`, admins only: moderators can't read the table, so they
 * get `null`).
 */
export async function loadBanLinkedAccounts(client: MaholClient): Promise<boolean | null> {
  const { data, error } = await client
    .from("app_settings")
    .select("ban_linked_accounts")
    .eq("id", true)
    .maybeSingle();
  if (error) fail(error);
  return data ? data.ban_linked_accounts : null;
}

export interface AccountSettings {
  hostsNeedCheckedId: boolean;
  signupLimits: SignupLimits;
}

/** Phase 2.6: who may host, and how many new accounts an hour. Admins only (RLS). */
export async function loadAccountSettings(client: MaholClient): Promise<AccountSettings> {
  const { data, error } = await client
    .from("app_settings")
    .select(
      "hosts_need_checked_id, signups_per_hour, email_signups_per_hour, signups_per_connection_per_hour",
    )
    .eq("id", true)
    .single();
  if (error) fail(error);
  return {
    hostsNeedCheckedId: data.hosts_need_checked_id,
    signupLimits: {
      total: data.signups_per_hour,
      email: data.email_signups_per_hour,
      connection: data.signups_per_connection_per_hour,
    },
  };
}

export async function loadRateLimitOverrides(client: MaholClient): Promise<unknown> {
  const { data, error } = await client
    .from("app_settings")
    .select("rate_limits")
    .eq("id", true)
    .maybeSingle();
  if (error) fail(error);
  return data?.rate_limits ?? {};
}

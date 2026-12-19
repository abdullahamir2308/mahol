/**
 * The notify function's database access (service role, server side only). Written against the
 * small DbClient interface below so unit tests can fake it; index.ts passes a supabase-js client.
 * Tables and columns follow the Wave 1 contract (docs/phases/phase-2-plan.md).
 */
import { normaliseLocale } from "./templates.ts";
import type {
  NotificationPatch,
  NotificationRow,
  NotifyStore,
  Recipient,
  SubscriptionRow,
} from "./types.ts";

/** `last_error` is for an operator to read, not a log: bound it so one bad reason cannot bloat a row. */
export const MAX_LAST_ERROR_LENGTH = 1000;

/** At most `max` characters, ending in "..." when cut, and never cutting a surrogate pair in half. */
export function truncateError(text: string, max: number = MAX_LAST_ERROR_LENGTH): string {
  if (text.length <= max) return text;
  let end = max - 3;
  const last = text.charCodeAt(end - 1);
  // A lone high surrogate is not valid in the JSON body PostgREST would reject.
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${text.slice(0, end)}...`;
}

export interface DbError {
  message: string;
  code?: string;
}
export interface DbResult {
  data: unknown;
  error: DbError | null;
}
/** The slice of the supabase-js query builder this file uses. */
export interface DbQuery extends PromiseLike<DbResult> {
  select(columns: string): DbQuery;
  eq(column: string, value: unknown): DbQuery;
  in(column: string, values: readonly unknown[]): DbQuery;
  maybeSingle(): PromiseLike<DbResult>;
}
export interface DbTable {
  select(columns: string): DbQuery;
  update(values: Record<string, unknown>): DbQuery;
  delete(): DbQuery;
}
export interface DbClient {
  from(table: string): DbTable;
}

const NOTIFICATION_COLUMNS =
  "id, user_id, type, payload, created_at, deliver_after, delivery_status, attempts, last_error";

function check(operation: string, result: DbResult): unknown {
  if (result.error) {
    throw new Error(`store.${operation} failed: ${result.error.code ?? result.error.message}`);
  }
  return result.data;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createSupabaseStore(db: DbClient): NotifyStore {
  return {
    async getNotification(id) {
      const data = check(
        "getNotification",
        await db.from("notifications").select(NOTIFICATION_COLUMNS).eq("id", id).maybeSingle(),
      );
      return data ? (data as NotificationRow) : null;
    },

    async getRecipient(userId): Promise<Recipient | null> {
      const data = check(
        "getRecipient",
        await db
          .from("profiles")
          .select("locale, notification_prefs, cities(timezone)")
          .eq("id", userId)
          .maybeSingle(),
      );
      if (!isRecord(data)) return null;
      // Many-to-one embeds come back as an object; tolerate an array too.
      const city = Array.isArray(data.cities) ? data.cities[0] : data.cities;
      return {
        locale: normaliseLocale(typeof data.locale === "string" ? data.locale : null),
        prefs: isRecord(data.notification_prefs) ? data.notification_prefs : null,
        timezone: isRecord(city) && typeof city.timezone === "string" ? city.timezone : null,
      };
    },

    async listSubscriptions(userId) {
      const data = check(
        "listSubscriptions",
        await db
          .from("push_subscriptions")
          .select("id, endpoint, p256dh, auth, failed_count")
          .eq("user_id", userId)
          .eq("kind", "webpush"),
      );
      return Array.isArray(data) ? (data as SubscriptionRow[]) : [];
    },

    async deleteSubscription(id) {
      check("deleteSubscription", await db.from("push_subscriptions").delete().eq("id", id));
    },

    async setSubscriptionFailedCount(id, count) {
      check(
        "setSubscriptionFailedCount",
        await db.from("push_subscriptions").update({ failed_count: count }).eq("id", id),
      );
    },

    async claimAttempt(id, expectedAttempts) {
      const data = check(
        "claimAttempt",
        await db
          .from("notifications")
          .update({ attempts: expectedAttempts + 1 })
          .eq("id", id)
          .eq("attempts", expectedAttempts)
          .in("delivery_status", ["pending", "failed"])
          .select("id"),
      );
      return Array.isArray(data) && data.length === 1;
    },

    async updateNotification(id, patch: NotificationPatch) {
      const values: Record<string, unknown> = { ...patch };
      if (typeof patch.last_error === "string") values.last_error = truncateError(patch.last_error);
      check("updateNotification", await db.from("notifications").update(values).eq("id", id));
    },
  };
}

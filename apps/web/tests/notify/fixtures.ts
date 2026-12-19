import type { Logger } from "../../../../supabase/functions/_shared/log.ts";
import type {
  NotificationPatch,
  NotificationRow,
  NotifyStore,
  Recipient,
  SubscriptionRow,
} from "../../../../supabase/functions/notify/types.ts";

export const USER = "00000000-0000-4000-8000-0000000000aa";
export const PLAN = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
export const NOTIFICATION_ID = "11111111-1111-4111-8111-111111111111";
export const FCM = "https://fcm.googleapis.com/fcm/send/device-1-SECRET-TOKEN";
export const MOZ = "https://updates.push.services.mozilla.com/wpush/v2/device-2-SECRET-TOKEN";

export function notification(overrides: Partial<NotificationRow> = {}): NotificationRow {
  return {
    id: NOTIFICATION_ID,
    user_id: USER,
    type: "request_approved",
    payload: { plan_id: PLAN, plan_title: "Sunday cricket", actor_name: "Sana K." },
    created_at: "2027-03-10T07:00:00.000Z",
    deliver_after: "2027-03-10T07:00:00.000Z", // 12:00 in Karachi
    delivery_status: "pending",
    attempts: 0,
    last_error: null,
    ...overrides,
  };
}

export function subscription(id: string, endpoint = FCM, failedCount = 0): SubscriptionRow {
  return { id, endpoint, p256dh: "p256dh-" + id, auth: "auth-" + id, failed_count: failedCount };
}

/** An in-memory NotifyStore with the same semantics as the Supabase-backed one. */
export function memoryStore(
  rows: NotificationRow[],
  subscriptions: SubscriptionRow[] = [],
  recipient: Recipient | null = { locale: "en", prefs: null, timezone: "Asia/Karachi" },
) {
  const notifications = new Map(rows.map((row) => [row.id, { ...row }]));
  const subs = new Map(subscriptions.map((sub) => [sub.id, { ...sub }]));
  const calls: string[] = [];
  const failures = { claim: false, update: false, delete: false };
  const store: NotifyStore & {
    notifications: typeof notifications;
    subs: typeof subs;
    calls: string[];
    recipient: Recipient | null;
    failures: typeof failures;
  } = {
    notifications,
    subs,
    calls,
    recipient,
    failures,
    async getNotification(id) {
      calls.push("getNotification");
      const row = notifications.get(id);
      return row ? { ...row } : null;
    },
    async getRecipient() {
      calls.push("getRecipient");
      return store.recipient;
    },
    async listSubscriptions() {
      calls.push("listSubscriptions");
      return [...subs.values()].map((sub) => ({ ...sub }));
    },
    async deleteSubscription(id) {
      calls.push(`deleteSubscription:${id}`);
      if (failures.delete) throw new Error("db down");
      subs.delete(id);
    },
    async setSubscriptionFailedCount(id, count) {
      calls.push(`setSubscriptionFailedCount:${id}:${count}`);
      const sub = subs.get(id);
      if (sub) sub.failed_count = count;
    },
    async claimAttempt(id, expected) {
      calls.push("claimAttempt");
      const row = notifications.get(id);
      if (failures.claim || !row || row.attempts !== expected) return false;
      if (row.delivery_status !== "pending" && row.delivery_status !== "failed") return false;
      row.attempts = expected + 1;
      return true;
    },
    async updateNotification(id, patch: NotificationPatch) {
      calls.push("updateNotification");
      if (failures.update) throw new Error("db down");
      const row = notifications.get(id);
      if (row) Object.assign(row, patch);
    },
  };
  return store;
}

export interface LogLine {
  level: string;
  msg: string;
  [key: string]: unknown;
}

/** Captures what the function logs, as the parsed JSON lines would look in the Supabase log explorer. */
export function captureLogs() {
  const lines: LogLine[] = [];
  const log: Logger = {
    info: (msg, fields) => void lines.push({ level: "info", msg, ...fields }),
    warn: (msg, fields) => void lines.push({ level: "warn", msg, ...fields }),
    error: (msg, fields) => void lines.push({ level: "error", msg, ...fields }),
  };
  return { log, lines };
}

/** A clock the test moves by hand. */
export function clock(startIso: string) {
  let current = Date.parse(startIso);
  return {
    now: () => new Date(current),
    set: (iso: string) => void (current = Date.parse(iso)),
    advance: (ms: number) => void (current += ms),
  };
}

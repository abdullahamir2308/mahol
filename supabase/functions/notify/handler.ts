/**
 * The notify function's logic, free of Deno and Supabase imports so it can be unit tested.
 * index.ts wires it to Deno.serve and the Supabase-backed store (store.ts).
 *
 * Lifecycle of one notifications row (docs/phases/phase-2-plan.md, Wave 1 contract):
 *
 *   pending|failed --(prefs off)------------------> skipped
 *   pending|failed --(no/expired subscriptions)----> skipped
 *   pending|failed --(quiet hours)-----------------> pending, deliver_after = next 08:00 local
 *   pending|failed --(>= 1 device accepted)--------> sent
 *   pending|failed --(transient error)-------------> failed, deliver_after = now + backoff
 *   pending|failed --(5th attempt fails, or the push service refuses the request itself, e.g. 400)--> dead
 *
 * Delivery is at-least-once: a crash after a push service accepted the message but before the row is
 * marked sent (or a retry after one of several devices failed) can show the same notification twice.
 * The service worker tags each notification (`tag`), so the browser replaces a duplicate in place.
 *
 * A subscription is deleted only when the push service says it is gone (404/410) or its keys cannot be
 * used. 401/403 mean the push service refused OUR VAPID credentials (`notify.config_error`): the row is
 * retried and the subscriptions are left alone, so fixing the keys needs no re-subscribe.
 *
 * The pg_cron sweep (every 5 min) re-posts pending/failed rows whose deliver_after has passed, so
 * retries, deferrals and crash recovery all use the same path.
 */
import { createLogger, describeError, type LogFields, type Logger } from "../_shared/log.ts";
import { isAllowedPushEndpoint } from "../_shared/push-endpoints.ts";
import { timingSafeEqual } from "../_shared/timing-safe.ts";
import {
  isCredentialRejection,
  sendWebPush,
  type PushOutcome,
  type PushTarget,
  type SendOptions,
  type VapidKeys,
} from "../_shared/webpush.ts";
import { checkPreferences, isNotificationType, type NotificationType } from "./prefs.ts";
import { checkQuietHours } from "./quiet-hours.ts";
import { renderNotification } from "./templates.ts";
import type { NotifyStore, SubscriptionRow } from "./types.ts";

export const MAX_ATTEMPTS = 5;
/** Minutes to wait after the 1st, 2nd, 3rd and 4th failed attempt (the sweep runs every 5 min, so this is a floor). */
export const BACKOFF_MINUTES: readonly number[] = [1, 5, 15, 30];
/** The database clock and this one can differ by a moment; a row due "now" must not be deferred for 5 minutes. */
const DUE_TOLERANCE_MS = 5_000;
const MAX_REQUEST_BYTES = 1024;
const HOUR_MS = 3_600_000;

/** Reminders are useless late: past this age a pending one is skipped instead of sent. Everything else: a day. */
const STALE_AFTER_MS: Partial<Record<NotificationType, number>> = {
  reminder_24h: 2 * HOUR_MS,
  reminder_2h: HOUR_MS,
  confirm_request: HOUR_MS,
};
const DEFAULT_STALE_AFTER_MS = 24 * HOUR_MS;

/** How long the push service may hold a message for an offline device, and how urgent it is. */
function deliveryOptions(type: NotificationType): SendOptions {
  switch (type) {
    case "reminder_2h":
    case "confirm_request":
      return { ttl: 3_600, urgency: "high" };
    case "reminder_24h":
      return { ttl: 7_200, urgency: "normal" };
    case "chat_message":
      return { ttl: 3_600, urgency: "normal" };
    default:
      return { ttl: 86_400, urgency: "normal" };
  }
}

export interface NotifyDeps {
  store: NotifyStore;
  /** Shared secret expected in x-notify-secret (same value as the database's Vault `notify_secret`). */
  secret: string | undefined;
  vapid: VapidKeys;
  /** A reason to refuse work (for example an unusable VAPID key). Checked after authentication. */
  configProblem?: string | null;
  send?: (
    target: PushTarget,
    payload: string,
    vapid: VapidKeys,
    options: SendOptions,
  ) => Promise<PushOutcome>;
  now?: () => Date;
  log?: Logger;
  isAllowedEndpoint?: (endpoint: string) => boolean;
}

export type ProcessResult =
  | { status: "not_found" }
  | { status: "noop"; reason: string }
  | { status: "busy" }
  | { status: "deferred"; reason: "quiet_hours" | "not_due"; deliver_after: string }
  | { status: "skipped"; reason: string }
  | { status: "sent"; devices: number }
  | { status: "failed"; reason: string; deliver_after: string }
  | { status: "dead"; reason: string };

function summarise(reasons: string[]): string {
  const counts = new Map<string, number>();
  for (const reason of reasons) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return [...counts].map(([reason, n]) => (n > 1 ? `${reason} x${n}` : reason)).join("; ");
}

/** Delivers one notification. Throws only when the database cannot be read or written. */
export async function processNotification(
  deps: NotifyDeps,
  notificationId: string,
): Promise<ProcessResult> {
  const { store } = deps;
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? createLogger("notify");
  const send =
    deps.send ??
    ((target, payload, vapid, options) => sendWebPush(target, payload, vapid, options));
  const isAllowedEndpoint = deps.isAllowedEndpoint ?? isAllowedPushEndpoint;
  const startedAt = now().getTime();
  const latency = () => now().getTime() - startedAt;

  const row = await store.getNotification(notificationId);
  if (!row) {
    log.warn("notify.not_found", { notification_id: notificationId });
    return { status: "not_found" };
  }
  const base = { notification_id: row.id, type: row.type };

  // Idempotent: the trigger, the sweep and a manual re-drive may all post the same id.
  if (row.delivery_status !== "pending" && row.delivery_status !== "failed") {
    return { status: "noop", reason: row.delivery_status };
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    await store.updateNotification(row.id, {
      delivery_status: "dead",
      last_error: row.last_error ?? "max attempts reached",
    });
    log.error("notify.failed", {
      ...base,
      attempt: row.attempts,
      final: true,
      error: "max attempts reached",
    });
    return { status: "dead", reason: "max_attempts" };
  }

  const nowDate = now();
  const dueAt = Date.parse(row.deliver_after);
  if (Number.isFinite(dueAt) && dueAt - nowDate.getTime() > DUE_TOLERANCE_MS) {
    return { status: "deferred", reason: "not_due", deliver_after: row.deliver_after };
  }

  // Records a failed attempt: retry later with backoff, or dead-letter it.
  const fail = async (
    attempt: number,
    reason: string,
    permanent: boolean,
  ): Promise<ProcessResult> => {
    if (permanent || attempt >= MAX_ATTEMPTS) {
      await store.updateNotification(row.id, { delivery_status: "dead", last_error: reason });
      log.error("notify.failed", {
        ...base,
        attempt,
        final: true,
        error: reason,
        latency_ms: latency(),
      });
      return { status: "dead", reason };
    }
    const wait = BACKOFF_MINUTES[Math.min(attempt, BACKOFF_MINUTES.length) - 1] ?? 30;
    const deliverAfter = new Date(now().getTime() + wait * 60_000).toISOString();
    await store.updateNotification(row.id, {
      delivery_status: "failed",
      last_error: reason,
      deliver_after: deliverAfter,
    });
    log.warn("notify.failed", {
      ...base,
      attempt,
      final: false,
      error: reason,
      retry_in_min: wait,
      latency_ms: latency(),
    });
    return { status: "failed", reason, deliver_after: deliverAfter };
  };
  const skip = async (
    reason: string,
    detail: string,
    extra: LogFields = {},
  ): Promise<ProcessResult> => {
    await store.updateNotification(row.id, {
      delivery_status: "skipped",
      last_error: `skipped: ${detail}`,
    });
    log.info("notify.skipped", { ...base, reason, ...extra });
    return { status: "skipped", reason };
  };

  if (!isNotificationType(row.type)) {
    // The database knows a type this function does not (deployed out of order): count the attempt, retry later.
    if (!(await store.claimAttempt(row.id, row.attempts))) return { status: "busy" };
    return fail(row.attempts + 1, `unknown notification type: ${row.type}`, false);
  }
  const type = row.type;

  const staleAfter = STALE_AFTER_MS[type] ?? DEFAULT_STALE_AFTER_MS;
  if (Number.isFinite(dueAt) && nowDate.getTime() - dueAt > staleAfter)
    return skip("stale", "stale");

  const recipient = await store.getRecipient(row.user_id);
  if (!recipient) return skip("recipient_missing", "recipient not found");

  const prefs = checkPreferences(type, recipient.prefs);
  if (!prefs.allowed) {
    return skip("pref_off", `${prefs.category} notifications are off`, {
      category: prefs.category,
    });
  }

  const quiet = checkQuietHours(type, nowDate, recipient.timezone);
  if (quiet.defer) {
    const until = quiet.until.toISOString();
    await store.updateNotification(row.id, { deliver_after: until });
    log.info("notify.deferred", { ...base, reason: "quiet_hours", deliver_after: until });
    return { status: "deferred", reason: "quiet_hours", deliver_after: until };
  }

  // Drop subscriptions the push services would never accept, then see who is left.
  const subscriptions: SubscriptionRow[] = [];
  for (const sub of await store.listSubscriptions(row.user_id)) {
    if (isAllowedEndpoint(sub.endpoint)) subscriptions.push(sub);
    else await store.deleteSubscription(sub.id);
  }
  if (subscriptions.length === 0) return skip("no_subscription", "no push subscription");

  // From here on the attempt counts, whatever happens.
  if (!(await store.claimAttempt(row.id, row.attempts))) {
    log.info("notify.busy", base);
    return { status: "busy" };
  }
  const attempt = row.attempts + 1;

  const rendered = renderNotification({
    id: row.id,
    type,
    payload: row.payload,
    locale: recipient.locale,
  });
  if (!rendered) return fail(attempt, `no template for type: ${row.type}`, false);

  const payload = JSON.stringify({
    v: 1,
    id: row.id,
    type,
    title: rendered.title,
    body: rendered.body,
    url: rendered.url,
    tag: rendered.tag,
    lang: rendered.lang,
  });
  const options = deliveryOptions(type);

  const results = await Promise.all(
    subscriptions.map(async (sub) => ({
      sub,
      outcome: await send(
        { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
        payload,
        deps.vapid,
        options,
      ),
    })),
  );

  let ok = 0;
  let gone = 0;
  let retry = 0;
  let rejected = 0;
  let credentialRefused = 0;
  let credentialStatus: number | null = null;
  const transient: string[] = [];
  const refused: string[] = [];
  for (const { sub, outcome } of results) {
    try {
      switch (outcome.kind) {
        case "ok":
          ok++;
          if (sub.failed_count > 0) await store.setSubscriptionFailedCount(sub.id, 0);
          break;
        case "gone":
          gone++;
          await store.deleteSubscription(sub.id);
          break;
        case "rejected":
          // Counted for visibility only: a subscription is never deleted for a refusal.
          rejected++;
          refused.push(outcome.reason);
          await store.setSubscriptionFailedCount(sub.id, sub.failed_count + 1);
          break;
        case "retry":
          retry++;
          if (isCredentialRejection(outcome)) {
            credentialRefused++;
            credentialStatus ??= outcome.status;
            transient.push(`VAPID credentials refused (${outcome.reason})`);
          } else {
            transient.push(outcome.reason);
          }
          break;
      }
    } catch (error) {
      // Housekeeping must not turn a delivered push into a failure.
      log.warn("notify.housekeeping_failed", { ...base, error: describeError(error) });
    }
  }

  const counts = {
    devices_ok: ok,
    devices_gone: gone,
    devices_retry: retry,
    devices_rejected: rejected,
  };

  if (credentialRefused > 0) {
    // Whatever else happened, this is for an operator: wrong or rotated VAPID keys, or keys that do not
    // match the public key the browsers subscribed with.
    log.error("notify.config_error", {
      ...base,
      attempt,
      status: credentialStatus,
      devices_refused: credentialRefused,
      devices_ok: ok,
      hint: "push service refused the VAPID credentials; check VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT",
    });
  }

  if (ok > 0) {
    await store.updateNotification(row.id, {
      delivery_status: "sent",
      sent_at: now().toISOString(),
      last_error: null,
    });
    log.info("notify.sent", { ...base, attempt, ...counts, latency_ms: latency() });
    return { status: "sent", devices: ok };
  }
  if (retry > 0) return fail(attempt, summarise(transient), false);
  if (rejected > 0) return fail(attempt, `rejected: ${summarise(refused)}`, true);

  await store.updateNotification(row.id, {
    delivery_status: "skipped",
    last_error: "skipped: all push subscriptions expired",
  });
  log.info("notify.skipped", { ...base, reason: "subscriptions_expired", ...counts });
  return { status: "skipped", reason: "subscriptions_expired" };
}

function json(
  status: number,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** HTTP front: POST { "notification_id": "..." } with header x-notify-secret. */
export function createNotifyHandler(deps: NotifyDeps): (request: Request) => Promise<Response> {
  const log = deps.log ?? createLogger("notify");
  return async (request) => {
    if (request.method !== "POST")
      return json(405, { error: "method_not_allowed" }, { Allow: "POST" });

    if (!deps.secret) {
      log.error("notify.misconfigured", { problem: "NOTIFY_SECRET is not set" });
      return json(503, { error: "not_configured" });
    }
    const provided = request.headers.get("x-notify-secret") ?? "";
    if (!(await timingSafeEqual(provided, deps.secret))) {
      log.warn("notify.unauthorized");
      return json(401, { error: "unauthorized" });
    }
    if (deps.configProblem) {
      log.error("notify.misconfigured", { problem: deps.configProblem });
      return json(503, { error: "not_configured" });
    }

    const text = await request.text();
    if (text.length > MAX_REQUEST_BYTES) return json(413, { error: "payload_too_large" });
    let id: unknown;
    try {
      id = (JSON.parse(text) as { notification_id?: unknown } | null)?.notification_id;
    } catch {
      return json(400, { error: "invalid_json" });
    }
    const notificationId = typeof id === "number" ? String(id) : id;
    if (typeof notificationId !== "string" || !ID_PATTERN.test(notificationId)) {
      return json(400, { error: "invalid_notification_id" });
    }

    try {
      const result = await processNotification(deps, notificationId);
      return json(result.status === "not_found" ? 404 : 200, result);
    } catch (error) {
      log.error("notify.error", { notification_id: notificationId, error: describeError(error) });
      return json(500, { error: "internal_error" });
    }
  };
}

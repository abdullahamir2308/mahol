import { z } from "zod";
import { uuidSchema } from "./ids";

/**
 * In-app notifications (S11) and their settings (S18), W2.4. The rows are written by the database
 * (`private.enqueue_notification`) and pushed by the `notify` Edge Function; the app reads its own
 * rows and sets `read_at`. These are the shapes the web app validates, the preference rules
 * (the same as supabase/functions/notify/prefs.ts, which a test compares) and where a tap leads.
 * Pure, no I/O.
 */

export const NOTIFICATION_TYPES = [
  "request_received",
  "request_approved",
  "request_declined",
  "waitlist_promoted",
  "plan_cancelled",
  "plan_updated",
  "chat_message",
  "reminder_24h",
  "reminder_2h",
  "confirm_request",
  "rate_plan",
  "crew_invite",
  "new_follower",
  "verification_decided",
  "report_actioned",
  "plan_created_on_behalf",
  // Phase 2.5 (G4): moderation notices. A person is told when Mahol warns them, hides something of
  // theirs or takes a plan down; the members of that plan hear "Mahol cancelled it", never "the host
  // cancelled". Payloads never name a reporter or hold a moderator note.
  "moderation_warning",
  "moderation_message_hidden",
  "moderation_plan_hidden",
  "plan_removed",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export function isNotificationType(value: unknown): value is NotificationType {
  return typeof value === "string" && (NOTIFICATION_TYPES as readonly string[]).includes(value);
}

/** The keys of `profiles.notification_prefs`. */
export const PREF_CATEGORIES = ["chat", "reminders", "requests", "social"] as const;
export type PrefCategory = (typeof PREF_CATEGORIES)[number];

/** null: always delivered (plan changes, verification and report outcomes cannot be switched off). */
export const TYPE_CATEGORY: Record<NotificationType, PrefCategory | null> = {
  request_received: "requests",
  request_approved: "requests",
  request_declined: "requests",
  waitlist_promoted: "requests",
  plan_cancelled: null,
  plan_updated: null,
  chat_message: "chat",
  reminder_24h: "reminders",
  reminder_2h: "reminders",
  confirm_request: "reminders",
  rate_plan: "reminders",
  crew_invite: "social",
  new_follower: "social",
  verification_decided: null,
  report_actioned: null,
  // An ambassador published a plan in the host's name: they must always hear about it.
  plan_created_on_behalf: null,
  // Safety messages cannot be switched off.
  moderation_warning: null,
  moderation_message_hidden: null,
  moderation_plan_hidden: null,
  plan_removed: null,
};

export type NotificationPrefs = Record<PrefCategory, boolean>;

/** Everything on: a missing key in the database means on. */
export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  chat: true,
  reminders: true,
  requests: true,
  social: true,
};

/** The saved preferences with every category filled in. Only an explicit `false` turns one off. */
export function normalizePrefs(value: unknown): NotificationPrefs {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    chat: source.chat !== false,
    reminders: source.reminders !== false,
    requests: source.requests !== false,
    social: source.social !== false,
  };
}

/** Body of the save action: all four switches, as booleans. */
export const notificationPrefsSchema = z
  .object({
    chat: z.boolean(),
    reminders: z.boolean(),
    requests: z.boolean(),
    social: z.boolean(),
  })
  .strict();

/** A rows-per-page the list loads at a time. */
export const NOTIFICATION_PAGE_SIZE = 20;

/** Which ids a "mark as read" call may carry. */
export const MAX_MARK_READ_IDS = 100;
export const markReadInputSchema = z.object({
  ids: z.array(uuidSchema).min(1).max(MAX_MARK_READ_IDS),
});

// --- Paging ---------------------------------------------------------------------------------------

export interface NotificationCursor {
  /** `created_at` of the last row of the previous page (ISO). */
  createdAt: string;
  id: string;
}

/** Opaque, URL-safe cursor for "older notifications". */
export function encodeNotificationCursor(cursor: NotificationCursor): string {
  return `${cursor.createdAt}|${cursor.id}`;
}

/** Null for anything that is not a cursor this module produced (never trust the client). */
export function decodeNotificationCursor(value: unknown): NotificationCursor | null {
  if (typeof value !== "string" || value.length > 100) return null;
  const [createdAt, id, extra] = value.split("|");
  if (extra !== undefined || !createdAt || !id) return null;
  if (!uuidSchema.safeParse(id).success) return null;
  const ms = Date.parse(createdAt);
  if (!Number.isFinite(ms) || !/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})$/.test(createdAt)) {
    return null;
  }
  return { createdAt, id };
}

export const loadMoreInputSchema = z.object({ cursor: z.string().max(100) });

// --- Tap targets ----------------------------------------------------------------------------------

function uuidOrNull(value: unknown): string | null {
  return typeof value === "string" && uuidSchema.safeParse(value).success
    ? value.toLowerCase()
    : null;
}

/**
 * Where tapping a notification goes inside the app. Built from validated ids only, so a payload can
 * never send anyone to an arbitrary address. It agrees with the push notification's own link
 * (`notificationUrl` in supabase/functions/notify/templates.ts), and a test compares the two.
 */
export function notificationHref(type: string, payload: unknown): string {
  const data = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const planId = uuidOrNull(data.plan_id);
  const actorId = uuidOrNull(data.actor_id);
  const crewId = uuidOrNull(data.crew_id);
  switch (type) {
    case "request_received":
      return planId ? `/plans/${planId}/requests` : "/notifications";
    case "chat_message":
      return planId ? `/p/${planId}/chat` : "/notifications";
    case "rate_plan":
      return planId ? `/plans/${planId}/after` : "/notifications";
    case "new_follower":
      return actorId ? `/u/${actorId}` : "/notifications";
    case "verification_decided":
      return "/verify";
    // A crew plan going live carries both ids: the plan is what the person acts on.
    case "crew_invite":
      return planId ? `/p/${planId}` : crewId ? `/crews/${crewId}` : "/notifications";
    case "report_actioned":
      return "/notifications";
    case "plan_created_on_behalf":
      return planId ? `/p/${planId}` : "/notifications";
    // The guidelines the warning points to; a hidden message was in this plan's chat.
    case "moderation_warning":
      return "/guidelines";
    case "moderation_message_hidden":
      return planId ? `/p/${planId}/chat` : "/notifications";
    // The plan is gone for everyone: its page would only say "not found". My plans is the useful place.
    case "moderation_plan_hidden":
    case "plan_removed":
      return "/plans";
    default:
      return planId ? `/p/${planId}` : "/notifications";
  }
}

/** The number shown on the nav badge: nothing for zero, and never wider than two digits. */
export function unreadBadgeCount(count: number): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  return Math.min(99, Math.floor(count));
}

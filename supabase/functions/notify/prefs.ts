/** Which notification types exist, which preference switch governs each, and the quiet-hours exemptions. */
import type { Recipient } from "./types.ts";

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
  // Phase 2.5 (G4): moderation notices. Types the database may send before this function knows them
  // are retried (handler.ts), so the deploy order migrations -> functions -> web loses nothing.
  "moderation_warning",
  "moderation_message_hidden",
  "moderation_plan_hidden",
  "plan_removed",
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export function isNotificationType(value: string): value is NotificationType {
  return (NOTIFICATION_TYPES as readonly string[]).includes(value);
}

/** The keys of profiles.notification_prefs (docs/phases/phase-2-plan.md, Wave 1 contract). */
export type PrefCategory = "chat" | "reminders" | "requests" | "social";

/**
 * null = always delivered. Plan changes and the two safety/moderation messages are not optional:
 * a person who muted "reminders" must still hear that a plan they joined was cancelled.
 */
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
  plan_created_on_behalf: null,
  // Safety messages are never optional.
  moderation_warning: null,
  moderation_message_hidden: null,
  moderation_plan_hidden: null,
  plan_removed: null,
};

/** Plan-day messages that are useless if held back until morning. */
export const QUIET_HOURS_EXEMPT: ReadonlySet<NotificationType> = new Set([
  "reminder_2h",
  "confirm_request",
]);

export type PrefDecision = { allowed: true } | { allowed: false; category: PrefCategory };

/** A category is off only when the person set it to exactly `false`; anything else (missing, null, junk) is on. */
export function checkPreferences(type: NotificationType, prefs: Recipient["prefs"]): PrefDecision {
  const category = TYPE_CATEGORY[type];
  if (category === null) return { allowed: true };
  if (prefs && typeof prefs === "object" && prefs[category] === false) {
    return { allowed: false, category };
  }
  return { allowed: true };
}

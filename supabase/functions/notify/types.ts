/** Shapes the notify function shares with its store. Mirrors the Wave 1 contract (docs/phases/phase-2-plan.md). */

export type Locale = "en" | "ur";

export type DeliveryStatus = "pending" | "sent" | "failed" | "skipped" | "dead";

/** A row of public.notifications. Only the columns the function reads. */
export interface NotificationRow {
  id: string;
  user_id: string;
  type: string;
  payload: Record<string, unknown> | null;
  created_at: string;
  deliver_after: string;
  delivery_status: DeliveryStatus;
  attempts: number;
  last_error: string | null;
}

/** What the function needs to know about the recipient (profiles + their city). */
export interface Recipient {
  locale: Locale;
  /** profiles.notification_prefs; a missing key means on. */
  prefs: Record<string, unknown> | null;
  /** The city's IANA timezone; null falls back to Asia/Karachi. */
  timezone: string | null;
}

/** A row of public.push_subscriptions (kind = 'webpush'). */
export interface SubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  failed_count: number;
}

export interface NotificationPatch {
  delivery_status?: DeliveryStatus;
  deliver_after?: string;
  last_error?: string | null;
  sent_at?: string | null;
}

/** Everything the function does to the database. The Supabase-backed version is store.ts. */
export interface NotifyStore {
  getNotification(id: string): Promise<NotificationRow | null>;
  getRecipient(userId: string): Promise<Recipient | null>;
  listSubscriptions(userId: string): Promise<SubscriptionRow[]>;
  deleteSubscription(id: string): Promise<void>;
  /** Sets failed_count on a subscription (reset to 0 after a success). */
  setSubscriptionFailedCount(id: string, count: number): Promise<void>;
  /**
   * Takes the right to deliver: attempts goes from `expectedAttempts` to +1 only if the row is still
   * pending/failed and nobody else moved it. False means another invocation (or the sweep) got there first.
   */
  claimAttempt(id: string, expectedAttempts: number): Promise<boolean>;
  updateNotification(id: string, patch: NotificationPatch): Promise<void>;
}

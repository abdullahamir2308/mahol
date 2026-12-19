/**
 * Push services Mahol accepts subscriptions from. An endpoint is a URL the browser hands us and the
 * notify function later POSTs to, so only the real push services of the major browsers are allowed:
 * Chrome, Edge, Brave, Opera and Samsung Internet (FCM), Firefox, Edge/Windows (WNS), Safari.
 *
 * This is the pattern of the CHECK constraint `push_subscriptions_webpush_shape` in
 * supabase/migrations/20261219100100_p2_notifications.sql, character for character, and identical to
 * supabase/functions/_shared/push-endpoints.ts (a test compares all three, including the SQL text).
 */
export const PUSH_ENDPOINT_PATTERN =
  /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com|([a-z0-9-]+\.)?push\.apple\.com)\//;

/** The database column allows 1 to 2048 characters. */
export const MAX_ENDPOINT_LENGTH = 2048;

export function isAllowedPushEndpoint(endpoint: unknown): boolean {
  return (
    typeof endpoint === "string" &&
    endpoint.length <= MAX_ENDPOINT_LENGTH &&
    PUSH_ENDPOINT_PATTERN.test(endpoint)
  );
}

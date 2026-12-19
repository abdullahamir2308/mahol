/**
 * Push services Mahol will talk to. A subscription endpoint is a URL the browser hands to us, so an
 * attacker with an account could otherwise make the function POST to any host. Only the services
 * behind the browsers' push APIs are allowed: Chrome, Edge, Brave, Opera and Samsung Internet (FCM),
 * Firefox (autopush), Edge/Windows (WNS) and Safari (APNs web push).
 *
 * This is the same pattern as the CHECK constraint `push_subscriptions_webpush_shape` in
 * supabase/migrations/20261219100100_p2_notifications.sql, character for character. The database
 * refuses anything else at write time; this copy keeps the web route and the notify function from
 * ever disagreeing with it. Keep apps/web/lib/push/endpoints.ts identical; a web test compares all
 * three (including the SQL text).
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

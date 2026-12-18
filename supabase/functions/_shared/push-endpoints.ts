/**
 * Push services Mahol will talk to. A subscription endpoint is a URL the browser hands to us, so an
 * attacker with an account could otherwise make the function POST to any host. Only the services
 * behind the browsers' push APIs are allowed: Chrome, Edge, Brave, Opera and Samsung Internet (FCM),
 * Firefox (autopush), Edge/Windows (WNS) and Safari (APNs web push).
 * Keep apps/web/lib/push/endpoints.ts identical; a web test compares the two.
 */
export const PUSH_HOST_SUFFIXES: readonly string[] = [
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "notify.windows.com",
  "push.apple.com",
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return PUSH_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

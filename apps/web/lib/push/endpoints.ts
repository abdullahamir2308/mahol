/**
 * Push services Mahol accepts subscriptions from. An endpoint is a URL the browser hands us and the
 * notify function later POSTs to, so only the real push services of the major browsers are allowed.
 * Keep identical to supabase/functions/_shared/push-endpoints.ts (a test compares them).
 */
export const PUSH_HOST_SUFFIXES: readonly string[] = [
  "fcm.googleapis.com", // Chrome, Edge, Brave, Opera, Samsung Internet
  "push.services.mozilla.com", // Firefox
  "notify.windows.com", // Edge on Windows (WNS)
  "push.apple.com", // Safari (web.push.apple.com)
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

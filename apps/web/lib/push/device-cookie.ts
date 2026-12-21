import { isAllowedPushEndpoint } from "./endpoints";

/**
 * Remembers which push endpoint belongs to THIS browser, so sign-out can delete that row on the
 * server even when the page's JavaScript never ran or timed out (W2.8). httpOnly: scripts can't read
 * it; set by POST /api/push/subscription, cleared by DELETE and by sign-out.
 */
export const PUSH_DEVICE_COOKIE = "mahol-push-device";

export function pushDeviceCookieOptions() {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    // Push subscriptions live long; the daily sync (lib/push/client.ts) refreshes this with the row.
    maxAge: 60 * 60 * 24 * 365,
  } as const;
}

/** The endpoint stored in the cookie, or null when absent or not a push service URL we accept. */
export function readPushDeviceCookie(value: string | undefined | null): string | null {
  return value && isAllowedPushEndpoint(value) ? value : null;
}

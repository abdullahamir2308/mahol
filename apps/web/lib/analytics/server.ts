// Server-side PostHog: events from server actions and route handlers, and the client that the flag
// helper (@/lib/flags) uses. Server code only: it imports posthog-node.
//
//   import { trackServer } from "@/lib/analytics/server";
//   import { after } from "next/server";
//   after(() => trackServer(user.id, "plan_published", { category, capacity, cost_bucket, audience }));
//
// Safe by default: with no NEXT_PUBLIC_POSTHOG_KEY there is no client, nothing is sent, and
// `trackServer` resolves without doing anything. It never throws.
import { PostHog } from "posthog-node";
import { logger } from "../log/logger";
import { analyticsConfigFromEnv } from "./config";
import type { EventName, TrackArgs } from "./events";
import { isSafeDistinctId, sanitizeProperties } from "./sanitize";
import { withTimeout } from "./timeout";

/** Network budget for any single PostHog call from a request, so a slow PostHog never stalls a page. */
export const POSTHOG_TIMEOUT_MS = 2000;

let client: PostHog | null | undefined;

/**
 * Shared server client, or null when PostHog is not configured. Built on first use. In serverless
 * functions events are sent immediately (`flushAt: 1`) because the process can freeze right after
 * the response.
 */
export function getPostHogServer(): PostHog | null {
  if (client !== undefined) return client;
  const config = analyticsConfigFromEnv();
  client = config
    ? new PostHog(config.key, {
        host: config.host,
        flushAt: 1,
        flushInterval: 0,
        requestTimeout: POSTHOG_TIMEOUT_MS,
        featureFlagsRequestTimeoutMs: POSTHOG_TIMEOUT_MS,
        disableGeoip: true,
      })
    : null;
  return client;
}

/** Drops the cached client (tests, or after the environment changed). */
export function resetPostHogServerForTests(): void {
  client = undefined;
}

/**
 * Sends one P1 event from the server. `distinctId` is the Supabase user id. Awaiting it is optional
 * but recommended inside `after()` so the function stays alive until the event is sent.
 */
export async function trackServer<E extends EventName>(
  distinctId: string,
  event: E,
  ...args: TrackArgs<E>
): Promise<void> {
  const posthog = getPostHogServer();
  if (!posthog) return;
  if (!isSafeDistinctId(distinctId)) {
    logger.warn("analytics event skipped: unsafe distinct id", { event });
    return;
  }
  const { properties, dropped } = sanitizeProperties(event, args[0]);
  if (dropped.length > 0) {
    logger.warn("analytics properties dropped", { event, dropped });
  }
  try {
    // posthog-node retries a failing request several times; never make a request wait for that.
    const sent = await withTimeout(
      posthog.captureImmediate({ distinctId, event, properties }).then(() => true),
      POSTHOG_TIMEOUT_MS,
    );
    if (sent === undefined) logger.warn("analytics event timed out", { event });
  } catch (error) {
    logger.warn("analytics event failed", { event, error });
  }
}

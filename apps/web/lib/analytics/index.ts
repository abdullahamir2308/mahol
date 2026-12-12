// Browser analytics (PostHog), docs/00-overview.md §13.
//
//   import { track } from "@/lib/analytics";
//   track("plan_shared", { channel: "whatsapp" });
//   track("plan_created");
//
// Server code uses `trackServer` from "@/lib/analytics/server" instead.
//
// Safe by default: with no NEXT_PUBLIC_POSTHOG_KEY nothing is loaded, nothing is sent and every
// function here is a no-op. posthog-js is imported lazily, so it costs no bundle on the first load.
import type { PostHog } from "posthog-js";
import { scrubUrl } from "../log/pii";
import { resolveAnalyticsConfig } from "./config";
import type { EventName, TrackArgs } from "./events";
import { isSafeDistinctId, sanitizeProperties } from "./sanitize";

export { costBucket } from "./events";
export type {
  Audience,
  CostBucket,
  EventName,
  PlanViewSource,
  ShareChannel,
  TrackArgs,
} from "./events";

// Referenced literally so Next.js inlines them into the client bundle.
const config = resolveAnalyticsConfig({
  key: process.env.NEXT_PUBLIC_POSTHOG_KEY,
  host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
});

let loading: Promise<PostHog | null> | undefined;

function load(): Promise<PostHog | null> {
  if (!config || typeof window === "undefined") return Promise.resolve(null);
  loading ??= import("posthog-js").then(({ default: posthog }) => {
    posthog.init(config.key, {
      api_host: config.host,
      // Events come only from `track`: nothing is captured on its own.
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      capture_exceptions: false, // errors go to Sentry
      rageclick: false,
      // Session replay is off, and so is every feature that loads extra scripts.
      disable_session_recording: true,
      disable_surveys: true,
      disable_product_tours: true,
      disable_conversations: true,
      disable_web_experiments: true,
      disable_external_dependency_loading: true,
      // Flags are evaluated on the server (docs/ops.md §10.5), so the browser does not fetch them.
      advanced_disable_flags: true,
      person_profiles: "identified_only",
      respect_dnt: true,
      // URLs can carry codes or phone numbers in the query string: scrub them.
      sanitize_properties: (properties) => {
        const clean = { ...properties };
        for (const key of ["$current_url", "$referrer"]) {
          if (typeof clean[key] === "string") clean[key] = scrubUrl(clean[key]);
        }
        return clean;
      },
    });
    return posthog;
  });
  return loading;
}

/** True when a PostHog key is configured for this build. */
export function isAnalyticsEnabled(): boolean {
  return config !== null;
}

/**
 * Sends one P1 event. Event names and property shapes are checked by the compiler; properties are
 * also filtered at runtime (allow-list, token-like values only). Never throws, never blocks.
 */
export function track<E extends EventName>(event: E, ...args: TrackArgs<E>): void {
  if (!config) return;
  const { properties, dropped } = sanitizeProperties(event, args[0]);
  if (dropped.length > 0 && process.env.NODE_ENV !== "production") {
    console.warn(`[analytics] ${event}: dropped properties ${dropped.join(", ")}`);
  }
  void load()
    .then((posthog) => posthog?.capture(event, properties))
    .catch(() => undefined);
}

/**
 * Links the browser to the signed-in user. Pass the Supabase user id and nothing else: no phone,
 * no name, no email. Call after sign-in.
 */
export function identify(userId: string): void {
  if (!config || !isSafeDistinctId(userId)) return;
  void load()
    .then((posthog) => posthog?.identify(userId))
    .catch(() => undefined);
}

/** Forgets the user on sign-out so the next person on this device starts anonymous. */
export function resetAnalytics(): void {
  if (!config) return;
  void load()
    .then((posthog) => posthog?.reset())
    .catch(() => undefined);
}

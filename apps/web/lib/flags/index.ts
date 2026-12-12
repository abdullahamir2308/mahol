// Server-side feature flags backed by PostHog. Evaluate on the server for anything gated
// (docs/ops.md §10.5); never trust a flag value that came from the browser.
//
//   import { isFeatureEnabled } from "@/lib/flags";
//   if (!(await isFeatureEnabled("public_signup", userIdOrAnonymousId))) return notInvited();
//
// Order of evaluation:
//   1. `FLAG_OVERRIDES` (JSON, for example {"public_signup":true}): local dev, CI and e2e only. It is
//      IGNORED when APP_ENV is production, so it can never open a flag there.
//   2. PostHog, when NEXT_PUBLIC_POSTHOG_KEY is set, with a 2 second budget.
//   3. The default in ./defaults.ts (`public_signup` = false) when PostHog is missing, slow, failing
//      or does not know the flag. This function never throws.
import { getPostHogServer, POSTHOG_TIMEOUT_MS } from "../analytics/server";
import { isSafeDistinctId } from "../analytics/sanitize";
import { withTimeout } from "../analytics/timeout";
import { logger } from "../log/logger";
import { FLAG_DEFAULTS, isFlagName, type FlagName } from "./defaults";

export { FLAG_DEFAULTS, FLAG_NAMES, type FlagName } from "./defaults";

export type FlagOptions = {
  /**
   * Properties PostHog may use to target the flag, for example `{ city: "lahore" }` for a per-city
   * rollout. Same rule as analytics: opaque slugs only, no PII.
   */
  properties?: Record<string, string>;
  /**
   * false: do not record a `$feature_flag_called` event for this check (for gate checks with a
   * fixed distinct id, e.g. the sign-up gate, which would otherwise pollute flag analytics).
   */
  sendEvents?: boolean;
};

/** Reads `FLAG_OVERRIDES`. Returns {} in production, on bad JSON, and for unknown flags or values. */
export function readFlagOverrides(
  env: Record<string, string | undefined> = process.env,
): Partial<Record<FlagName, boolean>> {
  if (env.APP_ENV === "production" || env.VERCEL_ENV === "production") return {};
  const raw = env.FLAG_OVERRIDES;
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const result: Partial<Record<FlagName, boolean>> = {};
    for (const [name, value] of Object.entries(parsed)) {
      if (isFlagName(name) && typeof value === "boolean") result[name] = value;
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * Is the flag on for this user? `distinctId` is the Supabase user id, or an opaque anonymous id for
 * visitors who are not signed in.
 */
export async function isFeatureEnabled(
  flag: FlagName,
  distinctId: string,
  options: FlagOptions = {},
): Promise<boolean> {
  const fallback = FLAG_DEFAULTS[flag] as boolean;

  const override = readFlagOverrides()[flag];
  if (override !== undefined) return override;

  const posthog = getPostHogServer();
  if (!posthog) return fallback;
  if (!isSafeDistinctId(distinctId)) {
    logger.warn("feature flag fell back to default: unsafe distinct id", { flag });
    return fallback;
  }

  try {
    const personProperties = Object.fromEntries(
      Object.entries(options.properties ?? {}).filter(([, value]) => isSafeDistinctId(value)),
    );
    const result = await withTimeout(
      posthog.isFeatureEnabled(flag, distinctId, {
        personProperties,
        ...(options.sendEvents === false ? { sendFeatureFlagEvents: false } : {}),
      }),
      POSTHOG_TIMEOUT_MS,
    );
    return result ?? fallback;
  } catch (error) {
    logger.warn("feature flag fell back to default: PostHog failed", { flag, error });
    return fallback;
  }
}

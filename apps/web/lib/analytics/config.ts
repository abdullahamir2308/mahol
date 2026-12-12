// PostHog configuration from the environment. No key means analytics and flags are off: nothing
// is imported, nothing is sent, nothing throws.
//
//   NEXT_PUBLIC_POSTHOG_KEY   project API key (phc_...), public by design. One project per environment.
//   NEXT_PUBLIC_POSTHOG_HOST  ingest host of that project, for example https://eu.i.posthog.com.
//                             Defaults to the US cloud.

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

export type AnalyticsConfig = { key: string; host: string };

/**
 * Takes the raw values (not `process.env`) because browser code must reference each
 * `process.env.NEXT_PUBLIC_*` variable literally for Next.js to inline it.
 */
export function resolveAnalyticsConfig(input: {
  key?: string | undefined;
  host?: string | undefined;
}): AnalyticsConfig | null {
  const key = input.key?.trim();
  if (!key) return null;
  const host = input.host?.trim().replace(/\/+$/, "");
  return { key, host: host || DEFAULT_POSTHOG_HOST };
}

/** Config for code that runs on the server, where `process.env` is a real object. */
export function analyticsConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): AnalyticsConfig | null {
  return resolveAnalyticsConfig({
    key: env.NEXT_PUBLIC_POSTHOG_KEY,
    host: env.NEXT_PUBLIC_POSTHOG_HOST,
  });
}

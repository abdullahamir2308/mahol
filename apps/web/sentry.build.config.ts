// Build-time Sentry setup, applied around the Next.js config by next.config.ts:
//
//   export default withSentry(nextConfig);
//
// Source maps are uploaded ONLY when SENTRY_AUTH_TOKEN is set (staging and production deploys in
// CI). Without it the build makes no request to Sentry and produces no source maps. Uploaded maps
// are deleted from the build output, so they are never served to browsers.
//
//   SENTRY_AUTH_TOKEN  secret, organisation auth token with project:releases scope. CI only.
//   SENTRY_ORG         organisation slug (not secret)
//   SENTRY_PROJECT     project slug (not secret)
//   SENTRY_RELEASE     release name; defaults to the git SHA (VERCEL_GIT_COMMIT_SHA, GIT_COMMIT_SHA)
//   APP_ENV            staging or production: recorded as the release's deploy environment
// Since v11 the build-time wrapper lives in its own entry point, away from the runtime SDK.
import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";
import { parseRate, resolveEnvironment } from "./sentry.shared.config";

type BuildEnv = Record<string, string | undefined>;

export type SentryBuildSettings = {
  authToken: string | undefined;
  org: string | undefined;
  project: string | undefined;
  release: string | undefined;
  deployEnv: "staging" | "production" | undefined;
  uploadsSourceMaps: boolean;
  /** Tracing code is only shipped when a traces sample rate above 0 is set at build time. */
  includesTracing: boolean;
};

/** Reads the build environment. Empty strings count as unset (an unset GitHub secret is ""). */
export function resolveBuildSettings(env: BuildEnv = process.env): SentryBuildSettings {
  const clean = (value: string | undefined) => (value?.trim() ? value.trim() : undefined);
  const authToken = clean(env.SENTRY_AUTH_TOKEN);
  const environment = resolveEnvironment(env.APP_ENV);
  return {
    authToken,
    org: clean(env.SENTRY_ORG),
    project: clean(env.SENTRY_PROJECT),
    release:
      clean(env.SENTRY_RELEASE) ?? clean(env.VERCEL_GIT_COMMIT_SHA) ?? clean(env.GIT_COMMIT_SHA),
    deployEnv: environment === "development" ? undefined : environment,
    // A token without org and project cannot upload: skip instead of failing the build.
    uploadsSourceMaps:
      authToken !== undefined &&
      clean(env.SENTRY_ORG) !== undefined &&
      clean(env.SENTRY_PROJECT) !== undefined,
    includesTracing: parseRate(env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE, 0) > 0,
  };
}

export function withSentry(config: NextConfig, env: BuildEnv = process.env): NextConfig {
  const settings = resolveBuildSettings(env);
  return withSentryConfig(
    {
      ...config,
      // The browser reads the release from here (instrumentation-client.ts).
      env: {
        ...config.env,
        ...(settings.release ? { NEXT_PUBLIC_SENTRY_RELEASE: settings.release } : {}),
      },
    },
    {
      org: settings.org,
      project: settings.project,
      authToken: settings.authToken,
      // Never send build telemetry to Sentry: no accounts, no network calls by default.
      telemetry: false,
      silent: !env.CI,
      // A Sentry problem must not block a deploy or a rollback: warn and carry on.
      errorHandler: (error: Error) =>
        console.warn(`[sentry] build step failed, continuing: ${error.message}`),
      release: {
        ...(settings.release ? { name: settings.release } : {}),
        // Linking commits needs the Sentry GitHub integration; not part of the baseline.
        setCommits: false,
        deploy: settings.deployEnv ? { env: settings.deployEnv } : false,
      },
      sourcemaps: {
        upload: settings.uploadsSourceMaps,
        delete: true,
      },
      // Keeps the browser bundle inside the 150 KB gz initial-JS budget (docs/ops.md §8.6). The SDK
      // adds its tracing integration to every page unless told otherwise, and tracing is a "Later"
      // item (§9.2). Debug logging and session replay code are never wanted.
      bundleSizeOptimizations: {
        excludeDebugStatements: true,
        excludeTracing: !settings.includesTracing,
        excludeReplayIframe: true,
        excludeReplayShadowDom: true,
        excludeReplayWorker: true,
      },
      widenClientFileUpload: true,
    },
  );
}

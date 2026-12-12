// Sentry for the Node.js server runtime. Loaded by instrumentation.ts. No DSN means no init.
import * as Sentry from "@sentry/nextjs";
import { resolveSentryOptions } from "./sentry.shared.config";

const options = resolveSentryOptions({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.APP_ENV ?? process.env.NEXT_PUBLIC_APP_ENV,
  // Same order as /api/health reports the commit, so Sentry and the health check agree.
  release:
    process.env.SENTRY_RELEASE || process.env.VERCEL_GIT_COMMIT_SHA || process.env.GIT_COMMIT_SHA,
  sampleRate: process.env.NEXT_PUBLIC_SENTRY_SAMPLE_RATE,
  tracesSampleRate: process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE,
});

if (options) Sentry.init(options);

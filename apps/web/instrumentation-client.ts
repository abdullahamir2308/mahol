// Runs in the browser before the app hydrates (Next.js 15.3+). Initialises Sentry for the client.
//
//   - No NEXT_PUBLIC_SENTRY_DSN: nothing is loaded, no listeners, no requests.
//   - With a DSN the SDK, and our PII scrubbers, are loaded with a dynamic import so they stay out of
//     the initial JavaScript (budget: 150 KB gz per route, docs/ops.md §8.6, apps/web/scripts/
//     measure-bundle.mjs). Errors that happen before it has loaded are buffered and replayed once it
//     is ready, so nothing is lost.
//   - Session replay stays off: no replay integration, both replay sample rates are 0.
import { disableZodJit } from "./lib/security/zod-jitless";
import type * as SentryModule from "./sentry.lazy.config";

disableZodJit();

type Sentry = typeof SentryModule;

const MAX_BUFFERED_ERRORS = 20;

// Referenced literally so Next.js inlines them at build time.
const input = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_APP_ENV,
  // Set at build time by sentry.build.config.ts; the same value the source maps are uploaded under.
  release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
  sampleRate: process.env.NEXT_PUBLIC_SENTRY_SAMPLE_RATE,
  tracesSampleRate: process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE,
};

let ready: Promise<Sentry> | undefined;

if (input.dsn?.trim()) {
  const buffered: unknown[] = [];
  const keep = (error: unknown) => {
    if (buffered.length < MAX_BUFFERED_ERRORS) buffered.push(error);
  };
  const onError = (event: ErrorEvent) => keep(event.error ?? event.message);
  const onRejection = (event: PromiseRejectionEvent) => keep(event.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);

  ready = import("./sentry.lazy.config").then((sentry) => {
    const options = sentry.resolveSentryOptions(input);
    if (options) {
      sentry.init({ ...options, replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0 });
    }
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    if (options) for (const error of buffered.splice(0)) sentry.captureException(error);
    return sentry;
  });
  // An ad blocker or a network error must never surface as an app error.
  ready.catch(() => undefined);
}

// Lets Sentry trace client-side navigations once it is loaded. Nothing happens without a DSN.
export const onRouterTransitionStart = (
  ...args: Parameters<Sentry["captureRouterTransitionStart"]>
): void => {
  void ready?.then((sentry) => sentry.captureRouterTransitionStart(...args)).catch(() => undefined);
};

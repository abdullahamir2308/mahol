// The only parts of the Sentry SDK, and of our own Sentry setup, that the browser needs.
// instrumentation-client.ts loads this module with a dynamic import, so none of it is in the
// initial JavaScript. Importing the whole package that way would keep every export (session
// replay, feedback, profiling) in the chunk; naming three exports here lets the bundler drop the
// rest. `resolveSentryOptions` is re-exported so the PII scrubbers load here too, not up front.
export { captureException, captureRouterTransitionStart, init } from "@sentry/nextjs";
export { resolveSentryOptions } from "./sentry.shared.config";

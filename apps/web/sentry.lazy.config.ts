// The only parts of the Sentry SDK the browser needs. instrumentation-client.ts loads this module
// with a dynamic import. Importing the whole package that way would keep every export (session
// replay, feedback, profiling) in the chunk; naming three exports here lets the bundler drop the rest.
export { captureException, captureRouterTransitionStart, init } from "@sentry/nextjs";

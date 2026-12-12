// Next.js instrumentation hook: runs once when a server instance starts (docs/ops.md §9.2).
// Sentry is initialised per runtime. With no NEXT_PUBLIC_SENTRY_DSN both files do nothing.
import * as Sentry from "@sentry/nextjs";

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

// Reports errors thrown in server components, route handlers and server actions. A no-op until
// Sentry is initialised.
export const onRequestError = Sentry.captureRequestError;

// Error reporting for browser code, such as `app/error.tsx` error boundaries.
//
//   "use client";
//   import { reportError } from "@/lib/log-client";
//   useEffect(() => reportError(error), [error]);
//
// Use this instead of importing `@sentry/nextjs` in client code: a static import puts the whole SDK
// (about 54 KB gzipped) into the initial JavaScript, against the 170 KB budget (docs/ops.md §8.6).
// React error boundaries catch errors before `window.onerror` sees them, so without this call a
// render error in a client component would never reach Sentry.
//
// A no-op without NEXT_PUBLIC_SENTRY_DSN. Never throws. Server code does not need it: errors thrown
// on the server reach Sentry through `onRequestError` (instrumentation.ts).

export function reportError(error: unknown): void {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN?.trim()) return;
  void import("../sentry.lazy.config")
    .then(({ captureException }) => captureException(error))
    .catch(() => undefined);
}

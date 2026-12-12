import { withRequestContext } from "@/lib/log";
import { debugNotFound, debugRoutesEnabled } from "../guard";

export const dynamic = "force-dynamic";

/**
 * Throws on purpose so the Sentry wiring can be verified end to end (staging only, see guard.ts).
 * 404 when ENABLE_DEBUG_ROUTES is not "true" or when running in production.
 */
export const GET = withRequestContext("/api/debug/sentry-test", () => {
  if (!debugRoutesEnabled()) return debugNotFound();
  throw new Error("Sentry test error from /api/debug/sentry-test (observability check, not a bug)");
});

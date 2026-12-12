import { trackServer } from "@/lib/analytics/server";
import { withRequestContext } from "@/lib/log";
import { debugNotFound, debugRoutesEnabled } from "../guard";

export const dynamic = "force-dynamic";

/**
 * Sends one `plan_created` event to PostHog from the server so the analytics wiring can be verified
 * before the real create flow exists (staging only, see guard.ts). The distinct id is synthetic.
 */
export const GET = withRequestContext("/api/debug/analytics-test", async () => {
  if (!debugRoutesEnabled()) return debugNotFound();
  await trackServer("debug-observability-check", "plan_created");
  return Response.json({ sent: "plan_created" }, { headers: { "Cache-Control": "no-store" } });
});

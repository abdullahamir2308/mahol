import { buildHealth } from "./health";

// Evaluated per request so the SHA is the running deployment's, never a build-time snapshot.
export const dynamic = "force-dynamic";

/** Liveness probe for Better Stack, CI smoke tests and release watches (docs/ops.md §7, §9). */
export function GET(): Response {
  return Response.json(buildHealth(), { headers: { "Cache-Control": "no-store" } });
}

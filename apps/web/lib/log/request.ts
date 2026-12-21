// Wrappers that open a request context for route handlers and server actions, log one line when
// the work finishes (status, duration_ms) and tag Sentry events with the same request id.
import { getIsolationScope } from "@sentry/nextjs";
import { REQUEST_ID_HEADER, resolveRequestId, runWithRequestContext } from "./context";
import { logger } from "./logger";

function tagSentry(requestId: string, route: string): void {
  try {
    const scope = getIsolationScope();
    scope.setTag("request_id", requestId);
    scope.setTag("route", route);
  } catch {
    // Sentry is not initialised (no DSN): nothing to tag.
  }
}

function withRequestIdHeader(response: Response, requestId: string): Response {
  try {
    response.headers.set(REQUEST_ID_HEADER, requestId);
    return response;
  } catch {
    // Immutable headers (for example Response.redirect()): copy the response.
    const copy = new Response(response.body, response);
    copy.headers.set(REQUEST_ID_HEADER, requestId);
    return copy;
  }
}

const elapsedMs = (startedAt: number) => Math.round(performance.now() - startedAt);

/**
 * Wraps a route handler:
 *
 *   export const GET = withRequestContext("/api/health", async (request) => Response.json({}));
 *
 * Reads `x-request-id` from the request (set by middleware or the platform) or makes one, puts it
 * in the log context, echoes it in the response header, and logs `request` with status and
 * duration. Errors are logged and re-thrown so Next.js and Sentry still see them.
 */
export function withRequestContext<R extends Request, Rest extends unknown[]>(
  route: string,
  handler: (request: R, ...rest: Rest) => Response | Promise<Response>,
): (request: R, ...rest: Rest) => Promise<Response> {
  return (request, ...rest) => {
    const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER));
    return runWithRequestContext({ requestId, route }, async () => {
      tagSentry(requestId, route);
      const startedAt = performance.now();
      try {
        const response = withRequestIdHeader(await handler(request, ...rest), requestId);
        const fields = { method: request.method, status: response.status };
        const duration_ms = elapsedMs(startedAt);
        if (response.status >= 500) logger.error("request failed", { ...fields, duration_ms });
        else logger.info("request", { ...fields, duration_ms });
        return response;
      } catch (error) {
        logger.error("request threw", {
          method: request.method,
          duration_ms: elapsedMs(startedAt),
          error,
        });
        throw error;
      }
    });
  };
}

/** Reads `x-request-id` from the current request's headers, when called inside a request. */
async function incomingRequestId(): Promise<string | undefined> {
  try {
    const { headers } = await import("next/headers");
    return (await headers()).get(REQUEST_ID_HEADER) ?? undefined;
  } catch {
    return undefined; // outside a request scope (tests, scripts)
  }
}

/**
 * Wraps a server action so its log lines carry a request id and one `action` line is written:
 *
 *   export const createPlan = withActionContext("createPlan", async (input: PlanInput) => { ... });
 */
/** Next.js's redirect() and notFound() errors (identified by their digest). */
function isNavigationSignal(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && /^NEXT_(REDIRECT|HTTP_ERROR_FALLBACK)/.test(digest);
}

export function withActionContext<Args extends unknown[], T>(
  name: string,
  action: (...args: Args) => Promise<T>,
): (...args: Args) => Promise<T> {
  return async (...args) => {
    const requestId = resolveRequestId(await incomingRequestId());
    const route = `action:${name}`;
    return runWithRequestContext({ requestId, route }, async () => {
      tagSentry(requestId, route);
      const startedAt = performance.now();
      try {
        const result = await action(...args);
        logger.info("action", { duration_ms: elapsedMs(startedAt) });
        return result;
      } catch (error) {
        // redirect() / notFound() throw on purpose: control flow, not a failure.
        if (isNavigationSignal(error)) {
          logger.info("action", { duration_ms: elapsedMs(startedAt), outcome: "redirect" });
          throw error;
        }
        logger.error("action threw", { duration_ms: elapsedMs(startedAt), error });
        throw error;
      }
    });
  };
}

// Logging for server code (route handlers, server actions, server components). Not for the browser.
//
//   import { logger, withRequestContext } from "@/lib/log";
//   export const GET = withRequestContext("/api/example", async () => {
//     logger.info("loaded", { plan_id });          // carries request_id and route automatically
//     return Response.json({ ok: true });
//   });
export {
  bindUser,
  getRequestId,
  hashUserId,
  REQUEST_ID_HEADER,
  runWithRequestContext,
} from "./context";
export { createLogger, logger } from "./logger";
export type { LogFields, Logger, LogLevel } from "./logger";
export { containsPii, scrubString, scrubUrl, scrubValue } from "./pii";
export { withActionContext, withRequestContext } from "./request";

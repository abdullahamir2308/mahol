// Structured JSON logger (docs/ops.md §9.2). One JSON object per line on stdout/stderr, which
// Vercel captures as-is. Fields: ts, level, msg, request_id, route, user_id_hash, duration_ms, plus
// whatever the caller adds. Everything the caller adds passes through the PII scrubber.
import { getRequestContext } from "./context";
import { scrubValue } from "./pii";

export type LogLevel = "debug" | "info" | "warn" | "error";

/** Fields every line may carry. Callers can add any other JSON-safe field. */
export type LogFields = {
  request_id?: string;
  route?: string;
  user_id_hash?: string;
  duration_ms?: number;
  [key: string]: unknown;
};

export type LogLine = {
  ts: string;
  level: LogLevel;
  msg: string;
  request_id?: string;
  route?: string;
  user_id_hash?: string;
  duration_ms?: number;
  [key: string]: unknown;
};

export type LogSink = (level: LogLevel, line: string) => void;

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function defaultSink(level: LogLevel, line: string): void {
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  // eslint-disable-next-line no-console -- stdout is the log transport; only info and debug use it
  else console.log(line);
}

let sink: LogSink = defaultSink;

/** Replaces where lines go (tests). Returns a function that restores the previous sink. */
export function setLogSink(next: LogSink): () => void {
  const previous = sink;
  sink = next;
  return () => {
    sink = previous;
  };
}

/** Minimum level from `LOG_LEVEL` (debug, info, warn, error, silent). Defaults to info. */
export function resolveLogThreshold(raw: string | undefined): number {
  const value = raw?.trim().toLowerCase();
  if (value === "silent") return Number.POSITIVE_INFINITY;
  if (value === "debug" || value === "info" || value === "warn" || value === "error") {
    return LEVEL_ORDER[value];
  }
  return LEVEL_ORDER.info;
}

/** Builds the line that is written. Exported so the shape is testable without a sink. */
export function buildLogLine(
  level: LogLevel,
  msg: string,
  fields: LogFields = {},
  now: Date = new Date(),
): LogLine {
  const context = getRequestContext();
  // Safe values first, then the caller's, so a caller can override request_id for a background job.
  const scrubbed = scrubValue(fields) as Record<string, unknown>;
  const line: LogLine = {
    ts: now.toISOString(),
    level,
    msg: scrubValue(msg) as string,
    ...(context?.requestId === undefined ? {} : { request_id: context.requestId }),
    ...(context?.route === undefined ? {} : { route: context.route }),
    ...(context?.userIdHash === undefined ? {} : { user_id_hash: context.userIdHash }),
    ...scrubbed,
  };
  return line;
}

export type Logger = {
  debug: (msg: string, fields?: LogFields) => void;
  info: (msg: string, fields?: LogFields) => void;
  warn: (msg: string, fields?: LogFields) => void;
  error: (msg: string, fields?: LogFields) => void;
};

/**
 * Logger with optional fields that are added to every line. Inside `withRequestContext` or
 * `runWithRequestContext` lines automatically carry the request id (and route and user hash).
 */
export function createLogger(base: LogFields = {}): Logger {
  const write = (level: LogLevel, msg: string, fields?: LogFields) => {
    if (LEVEL_ORDER[level] < resolveLogThreshold(process.env.LOG_LEVEL)) return;
    // Logging must never break a request, so a failure here is swallowed.
    try {
      sink(level, JSON.stringify(buildLogLine(level, msg, { ...base, ...fields })));
    } catch {
      // Nothing sensible left to do: the sink itself or the serialiser failed.
    }
  };
  return {
    debug: (msg, fields) => write("debug", msg, fields),
    info: (msg, fields) => write("info", msg, fields),
    warn: (msg, fields) => write("warn", msg, fields),
    error: (msg, fields) => write("error", msg, fields),
  };
}

/** Default logger. Prefer this one: `import { logger } from "@/lib/log"`. */
export const logger: Logger = createLogger();

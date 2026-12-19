/**
 * One JSON object per line on stdout (docs/ops.md §9.2): `level`, `msg`, `ts`, `service` plus flat
 * fields. Callers pass identifiers and counters, never names, phone numbers, push endpoints or
 * message text. Strings are scrubbed of URLs (an endpoint is a bearer capability) and truncated.
 */
export type LogValue = string | number | boolean | null | undefined;
export type LogFields = Record<string, LogValue>;
export type LogLevel = "info" | "warn" | "error";

export interface Logger {
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
}

const MAX_STRING = 300;

export function scrubText(text: string): string {
  const flat = text
    .replace(/https?:\/\/\S+/gi, "<url>")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > MAX_STRING ? `${flat.slice(0, MAX_STRING)}...` : flat;
}

/** A short, URL-free description of an unknown thrown value. */
export function describeError(error: unknown): string {
  if (error instanceof Error) return scrubText(`${error.name}: ${error.message}`);
  return scrubText(String(error));
}

export function createLogger(
  service: string,
  // Supabase collects stdout of an Edge Function as its logs.
  // eslint-disable-next-line no-console
  write: (line: string) => void = (line) => console.log(line),
  now: () => Date = () => new Date(),
): Logger {
  const emit = (level: LogLevel, msg: string, fields: LogFields = {}) => {
    const clean: Record<string, LogValue> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) continue;
      clean[key] = typeof value === "string" ? scrubText(value) : value;
    }
    write(JSON.stringify({ level, msg, ts: now().toISOString(), service, ...clean }));
  };
  return {
    info: (msg, fields) => emit("info", msg, fields),
    warn: (msg, fields) => emit("warn", msg, fields),
    error: (msg, fields) => emit("error", msg, fields),
  };
}

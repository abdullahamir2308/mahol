// Options shared by the Sentry client, server and edge initialisers (docs/ops.md §9.2).
// No Node APIs here: this file also ships to the browser and the Edge runtime.
//
// Behaviour contract:
//   - No DSN: `resolveSentryOptions` returns null and the callers do not call `Sentry.init`.
//     Sentry is then fully disabled: no network, no listeners, no errors.
//   - Events never carry phone numbers, emails, cookies, auth headers or IPs (`scrubSentryEvent`).
//   - Release is the git SHA; environment is staging, production or development.
import type { Breadcrumb, BrowserOptions, ErrorEvent, Event } from "@sentry/nextjs";
import { scrubString, scrubUrl, scrubValue } from "./lib/log/pii";

// Not exported by @sentry/nextjs, so taken from the option that receives it.
type TransactionEvent = Parameters<NonNullable<BrowserOptions["beforeSendTransaction"]>>[0];

export type AppEnvironment = "development" | "staging" | "production";

export type SentryInput = {
  /** NEXT_PUBLIC_SENTRY_DSN */
  dsn?: string | undefined;
  /** APP_ENV (server) or NEXT_PUBLIC_APP_ENV (browser) */
  environment?: string | undefined;
  /** Git SHA of the build */
  release?: string | undefined;
  /** NEXT_PUBLIC_SENTRY_SAMPLE_RATE: share of errors sent, default 1 */
  sampleRate?: string | undefined;
  /** NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE: share of requests traced, default 0 (off) */
  tracesSampleRate?: string | undefined;
};

export type SentryRuntimeOptions = {
  dsn: string;
  environment: AppEnvironment;
  release?: string;
  sampleRate: number;
  /** Absent (tracing off) unless a rate above 0 is configured. */
  tracesSampleRate?: number;
  sendDefaultPii: false;
  beforeSend: (event: ErrorEvent) => ErrorEvent;
  beforeSendTransaction: (event: TransactionEvent) => TransactionEvent;
  beforeBreadcrumb: (breadcrumb: Breadcrumb) => Breadcrumb;
};

/** Anything but staging or production is development, so a mislabelled build never alerts as production. */
export function resolveEnvironment(raw: string | undefined): AppEnvironment {
  const value = raw?.trim().toLowerCase();
  return value === "staging" || value === "production" ? value : "development";
}

/** Parses a rate from the environment into [0, 1]. Missing or invalid values use the fallback. */
export function parseRate(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

// --- PII scrubbing ------------------------------------------------------------------------------

type Loose = Record<string, unknown>;

const isRecord = (value: unknown): value is Loose =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Keeps only the opaque user id (the Supabase user id). Everything else identifies a person. */
function scrubUser(user: unknown): Loose | undefined {
  if (!isRecord(user) || typeof user.id !== "string") return undefined;
  return { id: scrubString(user.id) };
}

function scrubQueryString(query: unknown): unknown {
  if (typeof query === "string") return scrubUrl(`?${query.replace(/^\?/, "")}`).slice(1);
  return scrubValue(query);
}

function scrubRequest(request: unknown): unknown {
  if (!isRecord(request)) return request;
  const { cookies: _cookies, env: _env, ...rest } = request;
  const clean: Loose = { ...rest };
  if (typeof clean.url === "string") clean.url = scrubUrl(clean.url);
  if ("query_string" in clean) clean.query_string = scrubQueryString(clean.query_string);
  if ("headers" in clean) clean.headers = scrubValue(clean.headers);
  if ("data" in clean) clean.data = scrubValue(clean.data);
  return clean;
}

/** URL-valued keys inside breadcrumb data (fetch, xhr, navigation). */
const URL_KEYS = ["url", "from", "to"] as const;

export function scrubBreadcrumb<T extends Breadcrumb>(breadcrumb: T): T {
  const clean: Loose = { ...(breadcrumb as object) };
  if (typeof clean.message === "string") clean.message = scrubString(clean.message);
  if (isRecord(clean.data)) {
    const data: Loose = { ...clean.data };
    for (const key of URL_KEYS) {
      if (typeof data[key] === "string") data[key] = scrubUrl(data[key]);
    }
    clean.data = scrubValue(data);
  }
  return clean as T;
}

/**
 * Returns a copy of the event with PII removed. Sections that are rewritten: user (id only),
 * message, exception text, request (url, query, headers, body; cookies removed), breadcrumbs,
 * extra, contexts, tags. Stack frames, release and trace ids are kept.
 */
export function scrubSentryEvent<T extends Event>(event: T): T {
  const clean: Loose = { ...(event as object) };

  if ("user" in clean) {
    const user = scrubUser(clean.user);
    if (user) clean.user = user;
    else delete clean.user;
  }
  if (typeof clean.message === "string") clean.message = scrubString(clean.message);
  if (isRecord(clean.logentry) && typeof clean.logentry.message === "string") {
    clean.logentry = { ...clean.logentry, message: scrubString(clean.logentry.message) };
  }
  if (typeof clean.transaction === "string") clean.transaction = scrubUrl(clean.transaction);
  if (isRecord(clean.exception) && Array.isArray(clean.exception.values)) {
    clean.exception = {
      ...clean.exception,
      values: clean.exception.values.map((entry: unknown) =>
        isRecord(entry) && typeof entry.value === "string"
          ? { ...entry, value: scrubString(entry.value) }
          : entry,
      ),
    };
  }
  if ("request" in clean) clean.request = scrubRequest(clean.request);
  if (Array.isArray(clean.breadcrumbs)) {
    clean.breadcrumbs = clean.breadcrumbs.map((entry: Breadcrumb) => scrubBreadcrumb(entry));
  }
  for (const section of ["extra", "contexts", "tags"] as const) {
    if (section in clean) clean[section] = scrubValue(clean[section]);
  }
  return clean as T;
}

// --- Options ------------------------------------------------------------------------------------

/**
 * Builds the `Sentry.init` options, or null when there is no DSN (Sentry disabled).
 * Callers pass raw values because browser code must reference `process.env.NEXT_PUBLIC_*` literally.
 */
export function resolveSentryOptions(input: SentryInput): SentryRuntimeOptions | null {
  const dsn = input.dsn?.trim();
  if (!dsn) return null;
  const release = input.release?.trim();
  const tracesSampleRate = parseRate(input.tracesSampleRate, 0);
  return {
    dsn,
    environment: resolveEnvironment(input.environment),
    ...(release ? { release } : {}),
    sampleRate: parseRate(input.sampleRate, 1),
    // Errors only at the MVP (docs/ops.md §9.2: tracing at 10% comes later). Leaving the option out
    // (rather than passing 0) keeps the SDK from treating tracing as enabled.
    ...(tracesSampleRate > 0 ? { tracesSampleRate } : {}),
    sendDefaultPii: false,
    beforeSend: (event) => scrubSentryEvent(event),
    beforeSendTransaction: (event) => scrubSentryEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
  };
}

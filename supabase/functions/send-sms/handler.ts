/**
 * send-sms: Supabase Auth's Send SMS hook. Auth calls it for every code it would text, whoever asked:
 * our own POST /auth/otp, a direct call to /auth/v1/otp with the public key, or a phone change. Only
 * the first writes a one-time allowance (create_otp_send_allowance), so only the first is delivered.
 *
 *   1. Standard Webhooks signature and timestamp   401, nothing else happens
 *   2. consume_otp_send_allowance                  country, phone change, allowance, replay, hourly
 *                                                  limit; one transaction
 *   3. the provider adapter                        only when allowed and not a replay
 *
 * Free of Deno and Supabase imports so it can be unit tested; index.ts wires it up.
 *
 * Answers: a refusal is HTTP 200 with `{"error":{"http_code","message"}}`, which Auth passes on to its
 * caller with that status and message (a 4xx from us would become a bare 500). Our own HTTP status is
 * never 429 or 503: with a retry-after header those ask Auth to retry, and a retry can't change the outcome.
 * Logs carry the outcome and the country only: never the phone, the code or the signature.
 */
import { createLogger, describeError, type Logger } from "../_shared/log.ts";
import { parseWebhookSecret, verifyWebhook } from "../_shared/standard-webhooks.ts";
import type { Locale, SendResult, SmsProvider } from "./provider.ts";

/** Auth gives a hook 5 s in total. These leave a second for the network and a cold start. */
export const DATABASE_TIMEOUT_MS = 1_500;
export const PROVIDER_TIMEOUT_MS = 2_500;
/** A real event is about 2 KB. */
const MAX_BODY_CHARS = 64 * 1024;

export interface SendDecision {
  allowed: boolean;
  replayed: boolean;
  reason: string;
  country: string | null;
  /** This send brought the last hour to 80% of app_settings.sms_sends_per_hour, or more. */
  nearCap?: boolean;
}

export interface AllowanceStore {
  consume(user: object, webhookId: string, signal: AbortSignal): Promise<SendDecision>;
}

export interface SendSmsDeps {
  /** SEND_SMS_HOOK_SECRET, `v1,whsec_<base64>`. */
  secret: string | undefined;
  /** null when SMS_PROVIDER is missing, unknown or not allowed here; `problem` says which. */
  provider: SmsProvider | null;
  problem?: string;
  store: AllowanceStore;
  log?: Logger;
  now?: () => number;
  timeouts?: { databaseMs: number; providerMs: number };
}

/** The status Auth gives its caller. Reasons not listed are a server-side failure (500). */
const STATUS_BY_REASON = new Map([
  ["no_allowance", 403],
  ["invalid_phone", 403],
  ["phone_change_not_supported", 403],
  ["webhook_mismatch", 403],
  ["send_cap_reached", 429],
]);

function json(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

function refuse(reason: string) {
  return json(200, {
    error: { http_code: STATUS_BY_REASON.get(reason) ?? 500, message: `sms_refused: ${reason}` },
  });
}

class DeadlineError extends Error {}

/** Runs `work` with a deadline, even if it ignores the signal. */
async function withTimeout<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Reject first: an adapter that stops on the signal must not hide that this was a timeout.
      reject(new DeadlineError("timed out"));
      controller.abort();
    }, ms);
  });
  try {
    return await Promise.race([work(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

interface HookEvent {
  user: Record<string, unknown>;
  phone: string;
  /** Where Auth would send the code (`sms.phone`); older versions don't say. */
  destination: string;
  code: string;
  locale: Locale;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEvent(body: string): HookEvent | null {
  let event: unknown;
  try {
    event = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isObject(event) || !isObject(event.user) || !isObject(event.sms)) return null;
  const { user, sms } = event;
  const phone = typeof user.phone === "string" ? user.phone.replace(/^\+/, "") : "";
  const code = typeof sms.otp === "string" ? sms.otp : "";
  // No phone still goes to the database: it must see a phone change of an account without one.
  if (!/^\d{4,10}$/.test(code)) return null;
  const destination = typeof sms.phone === "string" ? sms.phone.replace(/^\+/, "") : phone;
  const metadata = isObject(user.user_metadata) ? user.user_metadata : {};
  return { user, phone, destination, code, locale: metadata.locale === "ur" ? "ur" : "en" };
}

export function createSendSmsHandler(deps: SendSmsDeps): (request: Request) => Promise<Response> {
  const log = deps.log ?? createLogger("send-sms");
  const key = parseWebhookSecret(deps.secret);
  const timeouts = deps.timeouts ?? {
    databaseMs: DATABASE_TIMEOUT_MS,
    providerMs: PROVIDER_TIMEOUT_MS,
  };

  return async (request) => {
    if (request.method !== "POST") return json(405, { error: "method_not_allowed" }, { allow: "POST" });
    // Fail closed: without a secret nobody can be authenticated.
    if (!key) {
      log.error("sms.misconfigured", { problem: "SEND_SMS_HOOK_SECRET is missing or malformed" });
      return json(500, { error: "not_configured" });
    }

    let body: string;
    try {
      body = await request.text();
    } catch {
      return json(400, { error: "invalid_body" });
    }
    if (body.length > MAX_BODY_CHARS) return json(413, { error: "too_large" });
    const check = await verifyWebhook({ key, headers: request.headers, body, now: deps.now?.() });
    if (!check.ok) {
      log.warn("sms.unauthorized", { reason: check.reason });
      return json(401, { error: "unauthorized" });
    }

    const event = parseEvent(body);
    if (!event) {
      log.error("sms.refused", { reason: "invalid_event" });
      return refuse("invalid_event");
    }
    if (!deps.provider) {
      log.error("sms.misconfigured", { problem: deps.problem ?? "no provider" });
      return refuse("not_configured");
    }

    let decision: SendDecision;
    try {
      decision = await withTimeout(timeouts.databaseMs, (signal) =>
        deps.store.consume(event.user, check.id, signal),
      );
    } catch (error) {
      log.error("sms.refused", { reason: "database_error", error: describeError(error) });
      return refuse("unavailable");
    }
    const { country } = decision;
    if (!decision.allowed) {
      const { reason, replayed } = decision;
      // The hourly limit (or its setting) stops real sign-ins, so that is an error and not routine.
      log[reason.startsWith("send_cap_") ? "error" : "warn"]("sms.refused", {
        reason,
        country,
        replayed,
      });
      return refuse(decision.reason);
    }
    if (decision.replayed) {
      // The first delivery of this id was allowed and handled; sending again would double the message.
      log.info("sms.replayed", { country });
      return json(200, {});
    }

    // Outcome only: how many were sent is in the database (docs/runbooks/deploy.md).
    if (decision.nearCap) log.warn("sms.cap_near", { threshold: "80%" });

    // The database vouched for user.phone only. A code meant for any other number is never sent.
    if (event.destination !== event.phone) {
      log.error("sms.refused", { reason: "destination_mismatch", country });
      return refuse("destination_mismatch");
    }

    let result: SendResult;
    const provider = deps.provider;
    try {
      result = await withTimeout(timeouts.providerMs, (signal) =>
        provider.send(
          { to: `+${event.phone}`, code: event.code, locale: event.locale },
          { signal },
        ),
      );
    } catch (error) {
      if (error instanceof DeadlineError) {
        // The provider may have taken the message: it can still arrive, with a code Auth has discarded.
        log.error("sms.timeout", { country, provider: provider.name });
        return refuse("provider_unavailable");
      }
      // Not even the error text: an adapter's error may quote the number or the code.
      result = { ok: false, reason: "unavailable" };
    }
    if (!result.ok) {
      log.error("sms.failed", { reason: result.reason, country, provider: provider.name });
      return refuse(`provider_${result.reason}`);
    }
    log.info("sms.sent", { country, provider: provider.name });
    return json(200, {});
  };
}

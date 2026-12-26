/**
 * send-email: Supabase Auth's Send Email hook. Auth calls it for every e-mail it would send, whoever asked:
 * our own POST /auth/email-code, or a direct call to /otp, /signup, /recover, /resend, /user or
 * /reauthenticate with the public key. Only the first is announced in the database (request_email_code), so
 * only the first is delivered.
 *
 *   1. Standard Webhooks signature and timestamp   401, nothing else happens
 *   2. consume_email_send_allowance                kind of e-mail, allowance and its permit, replay, daily limit
 *   3. the sender (provider.ts)                    only when allowed and not a replay
 *   4. return_email_send                           when the sender refused: its place in the day is free again
 *
 * Free of Deno and Supabase imports so it can be unit tested; index.ts wires it up.
 *
 * Answers: a refusal is HTTP 200 with `{"error":{"http_code","message"}}`, which Auth passes on to its caller.
 * Whatever wasn't announced gets one and the same answer, `email_refused: no_allowance`, which is also what
 * the Before User Created hook says for a new address (packages/db, SIGNUP_HOOK_MESSAGES). Our own status is
 * never 429 or 503: with a retry-after header those ask Auth to retry.
 * The permit is the random value our server put into the redirect address of its own request (`?permit=`): a
 * stranger asking for the same address at the same moment doesn't have it. Only its hash goes to the database.
 * Logs carry the outcome only: never the address, the code, the permit or the signature.
 */
import { DeadlineError, isObject, json, withTimeout } from "../_shared/hook-http.ts";
import { createLogger, describeError, type Logger } from "../_shared/log.ts";
import { parseWebhookSecret, verifyWebhook } from "../_shared/standard-webhooks.ts";
import { renderCodeEmail, type Locale } from "./message.ts";
import type { EmailProvider, SendResult } from "./provider.ts";

/** Auth gives a hook 5 s in total. Together these leave half a second for the network. */
export const TIMEOUTS_MS = { database: 1_500, provider: 2_300, giveBack: 700 };
/** A real event is about 2 KB. */
const MAX_BODY_CHARS = 64 * 1024;
/** Digits of a code by e-mail: Auth's setting mailer_otp_length, and EMAIL_OTP_LENGTH in packages/core. */
export const CODE_LENGTH = 8;
const CODE = new RegExp(`^\\d{${CODE_LENGTH}}$`);

export interface EmailDecision {
  allowed: boolean;
  replayed: boolean;
  reason: string;
  /** The language of the page the person asked on. */
  locale: Locale;
}

export type ReturnReason = "not_sent" | "daily_limit" | "monthly_limit";

export interface EmailAllowanceStore {
  consume(
    event: {
      user: object;
      action: string;
      webhookId: string;
      sender: string;
      /** SHA-256 in hex; null when the call had no permit. */
      permitHash: string | null;
    },
    signal: AbortSignal,
  ): Promise<EmailDecision>;
  giveBack(webhookId: string, reason: ReturnReason, signal: AbortSignal): Promise<void>;
}

export interface SendEmailDeps {
  /** SEND_EMAIL_HOOK_SECRET, `v1,whsec_<base64>`. */
  secret: string | undefined;
  /** null when EMAIL_PROVIDER or what it needs is missing or wrong; `problem` says which. */
  provider: EmailProvider | null;
  problem?: string;
  store: EmailAllowanceStore;
  log?: Logger;
  now?: () => number;
  timeouts?: { database: number; provider: number; giveBack: number };
}

/** The status Auth gives its caller. Reasons not listed are a server-side failure (500). */
const STATUS_BY_REASON = new Map([
  ["no_allowance", 403],
  ["daily_limit", 429],
  ["monthly_limit", 429],
]);

function refuse(reason: string) {
  return json(200, {
    error: { http_code: STATUS_BY_REASON.get(reason) ?? 500, message: `email_refused: ${reason}` },
  });
}

interface HookEvent {
  user: Record<string, unknown>;
  email: string;
  action: string;
  code: string;
  permit: string | null;
}

/** The `permit` in the redirect address, if it looks like one of ours (32 random bytes, base64url). */
function permitOf(redirectTo: unknown): string | null {
  if (typeof redirectTo !== "string") return null;
  try {
    const permit = new URL(redirectTo).searchParams.get("permit") ?? "";
    return /^[\w-]{43}$/.test(permit) ? permit : null;
  } catch {
    return null;
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function parseEvent(body: string): HookEvent | null {
  let event: unknown;
  try {
    event = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isObject(event) || !isObject(event.user) || !isObject(event.email_data)) return null;
  const { user, email_data: data } = event;
  return {
    user,
    // An account without an address (a phone account that adds one) still goes to the database.
    email: typeof user.email === "string" ? user.email.trim() : "",
    action: typeof data.email_action_type === "string" ? data.email_action_type : "",
    code: typeof data.token === "string" ? data.token : "",
    permit: permitOf(data.redirect_to),
  };
}

export function createSendEmailHandler(deps: SendEmailDeps): (request: Request) => Promise<Response> {
  const log = deps.log ?? createLogger("send-email");
  const key = parseWebhookSecret(deps.secret);
  const timeouts = deps.timeouts ?? TIMEOUTS_MS;

  return async (request) => {
    if (request.method !== "POST") return json(405, { error: "method_not_allowed" }, { allow: "POST" });
    // Fail closed: without a secret nobody can be authenticated.
    if (!key) {
      log.error("email.misconfigured", { problem: "SEND_EMAIL_HOOK_SECRET is missing or malformed" });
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
      log.warn("email.unauthorized", { reason: check.reason });
      return json(401, { error: "unauthorized" });
    }

    const event = parseEvent(body);
    if (!event) {
      log.error("email.refused", { reason: "invalid_event" });
      return refuse("invalid_event");
    }
    const provider = deps.provider;
    if (!provider) {
      log.error("email.misconfigured", { problem: deps.problem ?? "no provider" });
      return refuse("not_configured");
    }

    let decision: EmailDecision;
    try {
      const permitHash = event.permit === null ? null : await sha256Hex(event.permit);
      decision = await withTimeout(timeouts.database, (signal) =>
        deps.store.consume(
          {
            user: event.user,
            action: event.action,
            webhookId: check.id,
            sender: provider.name,
            permitHash,
          },
          signal,
        ),
      );
    } catch (error) {
      log.error("email.refused", { reason: "database_error", error: describeError(error) });
      return refuse("unavailable");
    }
    if (!decision.allowed) {
      const { reason, replayed } = decision;
      // Not announced is routine: anyone can cause it. Anything else stops real sign-ins.
      log[reason === "no_allowance" ? "warn" : "error"]("email.refused", {
        reason,
        replayed,
        // false for our own requests means that Auth dropped the redirect address (docs/runbooks/deploy.md).
        hasPermit: event.permit !== null,
      });
      return refuse(reason);
    }
    if (decision.replayed) {
      // The first delivery of this id was allowed and handled; sending again would double the message.
      log.info("email.replayed");
      return json(200, {});
    }

    let result: SendResult;
    if (CODE.test(event.code)) {
      const message = renderCodeEmail(event.code, decision.locale);
      try {
        result = await withTimeout(timeouts.provider, (signal) =>
          provider.send({ to: event.email, ...message }, { signal, idempotencyKey: check.id }),
        );
      } catch (error) {
        if (error instanceof DeadlineError) {
          // The sender may have taken it: it can still arrive, with a code Auth has discarded. So it counts.
          log.error("email.timeout", { provider: provider.name });
          return refuse("provider_unavailable");
        }
        // Not even the error text: an adapter's error may quote the address or the code.
        result = { ok: false, reason: "unavailable" };
      }
    } else {
      // The page asks for eight digits.
      result = { ok: false, reason: "wrong_code_length" };
    }
    if (result.ok) {
      log.info("email.sent", { provider: provider.name });
      return json(200, {});
    }

    const { reason } = result;
    const limit = reason === "daily_limit" || reason === "monthly_limit";
    log.error("email.failed", { reason, provider: provider.name });
    try {
      await withTimeout(timeouts.giveBack, (signal) =>
        deps.store.giveBack(check.id, limit ? reason : "not_sent", signal),
      );
    } catch (error) {
      // The place stays used: the safe side.
      log.error("email.give_back_failed", { error: describeError(error) });
    }
    return refuse(limit ? reason : `provider_${reason}`);
  };
}

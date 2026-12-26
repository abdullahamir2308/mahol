/**
 * Senders for the Send Email hook. EMAIL_PROVIDER names one:
 *
 *   resend     needs EMAIL_FROM and RESEND_API_KEY   (free: 100 a day, 3,000 a month)
 *   brevo      needs EMAIL_FROM and BREVO_API_KEY    (free: 300 a day; adds its own sticker to each e-mail)
 *   disabled   sends nothing and says so
 *   test       the local stack's own mailbox (http://127.0.0.1:54324), refused anywhere else
 *
 * How to change it: docs/runbooks/deploy.md, "Send Email hook".
 */
import { isLocalStack } from "../_shared/hook-http.ts";
import { SENDER_NAME, type RenderedEmail } from "./message.ts";

export interface EmailMessage extends RenderedEmail {
  to: string;
}

export type SendResult =
  | { ok: true }
  /** Certainly not sent. Expected failures are values; the handler treats a thrown error as `unavailable`. */
  | {
      ok: false;
      reason:
        | "disabled"
        | "rejected"
        | "unavailable"
        | "wrong_code_length"
        | "daily_limit"
        | "monthly_limit";
    };

export interface EmailProvider {
  readonly name: string;
  /** Must stop when `signal` aborts. Never logs or throws the address or the code. */
  send(
    message: EmailMessage,
    options: { signal: AbortSignal; idempotencyKey: string },
  ): Promise<SendResult>;
}

/** Sends nothing, always says so. The setting for an environment without a sender's account. */
export const disabledProvider: EmailProvider = {
  name: "disabled",
  send: () => Promise.resolve({ ok: false, reason: "disabled" }),
};

type Fetch = typeof fetch;

async function post(
  fetchImpl: Fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
): Promise<{ status: number; error: string }> {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", ...headers },
    body: JSON.stringify(body),
    signal,
  });
  if (response.ok) {
    await response.body?.cancel();
    return { status: response.status, error: "" };
  }
  // Only the machine-readable name: the text of an error may quote the address.
  const answer = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  const name = answer?.name ?? answer?.code;
  return { status: response.status, error: typeof name === "string" ? name : "" };
}

/** What a sender's HTTP answer means when it isn't one of its limits. */
const failure = (status: number): SendResult => ({
  ok: false,
  reason: status >= 500 || status === 429 ? "unavailable" : "rejected",
});

/** https://resend.com/docs/api-reference/emails/send-email, .../errors */
export function resendProvider(
  { from, apiKey }: { from: string; apiKey: string },
  fetchImpl: Fetch = fetch,
): EmailProvider {
  return {
    name: "resend",
    async send({ to, subject, text, html }, { signal, idempotencyKey }) {
      const { status, error } = await post(
        fetchImpl,
        "https://api.resend.com/emails",
        { authorization: `Bearer ${apiKey}`, "idempotency-key": idempotencyKey },
        { from: `${SENDER_NAME} <${from}>`, to: [to], subject, text, html },
        signal,
      );
      if (status < 300) return { ok: true };
      if (error === "daily_quota_exceeded") return { ok: false, reason: "daily_limit" };
      if (error === "monthly_quota_exceeded") return { ok: false, reason: "monthly_limit" };
      return failure(status);
    },
  };
}

/** https://developers.brevo.com/reference/sendtransacemail. Not tried with a real account. */
export function brevoProvider(
  { from, apiKey }: { from: string; apiKey: string },
  fetchImpl: Fetch = fetch,
): EmailProvider {
  return {
    name: "brevo",
    async send({ to, subject, text, html }, { signal, idempotencyKey }) {
      const { status, error } = await post(
        fetchImpl,
        "https://api.brevo.com/v3/smtp/email",
        { "api-key": apiKey },
        {
          sender: { name: SENDER_NAME, email: from },
          to: [{ email: to }],
          subject,
          textContent: text,
          htmlContent: html,
          headers: { "Idempotency-Key": idempotencyKey },
        },
        signal,
      );
      if (status < 300) return { ok: true };
      if (status === 402 || error === "not_enough_credits") return { ok: false, reason: "daily_limit" };
      return failure(status);
    },
  };
}

/** The mailbox of `supabase start` (Mailpit), by its name on the stack's own network. */
export const LOCAL_MAILBOX = "http://inbucket:8025";

export function localMailboxProvider(fetchImpl: Fetch = fetch, url = LOCAL_MAILBOX): EmailProvider {
  return {
    name: "test",
    async send({ to, subject, text, html }, { signal }) {
      const { status } = await post(
        fetchImpl,
        `${url}/api/v1/send`,
        {},
        {
          From: { Name: SENDER_NAME, Email: "codes@mahol.test" },
          To: [{ Email: to }],
          Subject: subject,
          Text: text,
          HTML: html,
        },
        signal,
      );
      return status < 300 ? { ok: true } : failure(status);
    },
  };
}

export interface ProviderEnv {
  name: string | undefined;
  from: string | undefined;
  resendApiKey: string | undefined;
  brevoApiKey: string | undefined;
  supabaseUrl: string | undefined;
}

/**
 * The adapter named by EMAIL_PROVIDER, or the reason there is none (the hook then refuses every message).
 * There is no default: an unset or misspelt value must not look like a choice.
 */
export function selectProvider(
  env: ProviderEnv,
  fetchImpl: Fetch = fetch,
): { provider: EmailProvider } | { problem: string } {
  const account = (
    keyName: string,
    apiKey: string | undefined,
    make: (options: { from: string; apiKey: string }, fetchImpl: Fetch) => EmailProvider,
  ) => {
    // An address only: anything else could add headers or recipients.
    if (!env.from || !/^[^\s<>"',;@]+@[^\s<>"',;@]+$/.test(env.from))
      return { problem: "EMAIL_FROM must be an address only" };
    if (!apiKey) return { problem: `${keyName} is not set` };
    return { provider: make({ from: env.from, apiKey }, fetchImpl) };
  };
  switch (env.name) {
    case "resend":
      return account("RESEND_API_KEY", env.resendApiKey, resendProvider);
    case "brevo":
      return account("BREVO_API_KEY", env.brevoApiKey, brevoProvider);
    case "disabled":
      return { provider: disabledProvider };
    case "test":
      return isLocalStack(env.supabaseUrl)
        ? { provider: localMailboxProvider(fetchImpl) }
        : { problem: "EMAIL_PROVIDER=test is refused on a deployed environment" };
    case undefined:
    case "":
      return { problem: "EMAIL_PROVIDER is not set" };
    default:
      return { problem: "EMAIL_PROVIDER is not a known adapter" };
  }
}

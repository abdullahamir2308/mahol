/**
 * Message providers for the Send SMS hook. How to add one: docs/runbooks/deploy.md, "Message provider".
 *
 * An adapter receives the code and the language, not finished text: WhatsApp sign-in messages are
 * templates the provider approved beforehand, and only the adapter knows its templates.
 */
import { isLocalStack } from "../_shared/hook-http.ts";

export { isLocalStack };

export type Locale = "en" | "ur";

export interface SmsMessage {
  /** E.164, with the leading +. */
  to: string;
  code: string;
  locale: Locale;
}

export type SendResult =
  | { ok: true }
  /** Expected failures are values; the handler also treats a thrown error as `unavailable`. */
  | { ok: false; reason: "disabled" | "rejected" | "unavailable" };

export interface SmsProvider {
  readonly name: string;
  /** Must stop when `signal` aborts (pass it to fetch). Never logs or throws the number or the code. */
  send(message: SmsMessage, options: { signal: AbortSignal }): Promise<SendResult>;
}

/** Sends nothing, always says so. The setting for an environment without a provider account. */
export const disabledProvider: SmsProvider = {
  name: "disabled",
  send: () => Promise.resolve({ ok: false, reason: "disabled" }),
};

export interface TestProvider extends SmsProvider {
  /** What would have been delivered, in this process's memory only. */
  readonly messages: SmsMessage[];
}

/** Local and CI only: keeps messages in memory. */
export function createTestProvider(): TestProvider {
  const messages: SmsMessage[] = [];
  return {
    name: "test",
    messages,
    send(message) {
      messages.push({ ...message });
      return Promise.resolve({ ok: true });
    },
  };
}

/**
 * The adapter named by SMS_PROVIDER, or the reason there is none (the hook then refuses every
 * message). There is no default: an unset or misspelt value must not look like a choice.
 */
export function selectProvider(env: {
  name: string | undefined;
  supabaseUrl: string | undefined;
}): { provider: SmsProvider } | { problem: string } {
  switch (env.name) {
    case "disabled":
      return { provider: disabledProvider };
    case "test":
      return isLocalStack(env.supabaseUrl)
        ? { provider: createTestProvider() }
        : { problem: "SMS_PROVIDER=test is refused on a deployed environment" };
    case undefined:
    case "":
      return { problem: "SMS_PROVIDER is not set" };
    default:
      return { problem: "SMS_PROVIDER is not a known adapter" };
  }
}

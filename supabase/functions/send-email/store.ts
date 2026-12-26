/**
 * The database half of the Send Email hook (service role only). The `user` object goes in unchanged; SQL reads
 * the address and any pending change from it.
 */
import type { RpcClient } from "../send-sms/store.ts";
import type { EmailAllowanceStore } from "./handler.ts";

export function createEmailAllowanceStore(client: RpcClient): EmailAllowanceStore {
  const call = async (fn: string, args: Record<string, unknown>, signal: AbortSignal) => {
    const { data, error } = await client.rpc(fn, args).abortSignal(signal);
    // The code only: a database message may quote its arguments.
    if (error) throw new Error(`${fn} failed: ${error.code || "error"}`);
    return (data ?? {}) as Record<string, unknown>;
  };
  return {
    async consume({ user, action, webhookId, sender, permitHash }, signal) {
      const row = await call(
        "consume_email_send_allowance",
        {
          p_user: user,
          p_action: action,
          p_webhook_id: webhookId,
          p_sender: sender,
          p_permit_hash: permitHash,
        },
        signal,
      );
      return {
        // Anything but the literal `true` is a refusal.
        allowed: row.allowed === true,
        replayed: row.replayed !== false,
        reason: typeof row.reason === "string" ? row.reason : "unavailable",
        locale: row.locale === "ur" ? "ur" : "en",
      };
    },
    async giveBack(webhookId, reason, signal) {
      await call("return_email_send", { p_webhook_id: webhookId, p_reason: reason }, signal);
    },
  };
}

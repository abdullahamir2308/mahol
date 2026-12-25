/**
 * The database half of the Send SMS hook: G1's consume_otp_send_allowance (service role only). The
 * `user` object goes in unchanged; SQL reads the phone and any pending phone change from it.
 */
import type { AllowanceStore, SendDecision } from "./handler.ts";

export interface RpcClient {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): {
    abortSignal(
      signal: AbortSignal,
    ): PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
  };
}

export function createAllowanceStore(client: RpcClient): AllowanceStore {
  return {
    async consume(user, webhookId, signal): Promise<SendDecision> {
      const { data, error } = await client
        .rpc("consume_otp_send_allowance", { p_user: user, p_webhook_id: webhookId })
        .abortSignal(signal);
      // The code only: a database message may quote its arguments.
      if (error) throw new Error(`consume_otp_send_allowance failed: ${error.code || "error"}`);
      const row = (data ?? {}) as Record<string, unknown>;
      return {
        // Anything but the literal `true` is a refusal.
        allowed: row.allowed === true,
        replayed: row.replayed !== false,
        reason: typeof row.reason === "string" ? row.reason : "unavailable",
        country: typeof row.country === "string" ? row.country : null,
        ...(row.near_cap === true ? { nearCap: true } : {}),
      };
    },
  };
}

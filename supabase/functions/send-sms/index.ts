/**
 * Edge Function `send-sms`: Supabase Auth's HTTP Send SMS hook (handler.ts explains the checks).
 *
 * Called by Supabase Auth, never from browsers. Auth sends no JWT, so it is deployed with
 * --no-verify-jwt and authenticates by the Standard Webhooks signature instead.
 * Runbook: docs/runbooks/deploy.md, "Send SMS hook".
 *
 * Environment (Supabase function secrets; SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected):
 *   SEND_SMS_HOOK_SECRET   `v1,whsec_<base64>`, the same value as in the Auth hook settings
 *   SMS_PROVIDER           `disabled`, or `test` on the local stack only (provider.ts)
 */
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { createSendSmsHandler } from "./handler.ts";
import { selectProvider } from "./provider.ts";
import { createAllowanceStore, type RpcClient } from "./store.ts";

const env = (name: string): string => Deno.env.get(name) ?? "";

const supabase = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const selected = selectProvider({ name: env("SMS_PROVIDER"), supabaseUrl: env("SUPABASE_URL") });

Deno.serve(
  createSendSmsHandler({
    secret: env("SEND_SMS_HOOK_SECRET") || undefined,
    provider: "provider" in selected ? selected.provider : null,
    problem: "problem" in selected ? selected.problem : undefined,
    store: createAllowanceStore(supabase as unknown as RpcClient),
  }),
);

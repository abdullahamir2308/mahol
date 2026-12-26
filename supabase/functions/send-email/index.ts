/**
 * Edge Function `send-email`: Supabase Auth's HTTP Send Email hook (handler.ts explains the checks).
 *
 * Called by Supabase Auth, never from browsers. Auth sends no JWT, so it is deployed with
 * --no-verify-jwt and authenticates by the Standard Webhooks signature instead.
 * Runbook: docs/runbooks/deploy.md, "Send Email hook".
 *
 * Environment (Supabase function secrets; SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected):
 *   SEND_EMAIL_HOOK_SECRET   `v1,whsec_<base64>`, the same value as in the Auth hook settings
 *   EMAIL_PROVIDER           `resend`, `brevo`, `disabled`, or `test` on the local stack only (provider.ts)
 *   EMAIL_FROM               the sender's address, without a name
 *   RESEND_API_KEY           for `resend`; BREVO_API_KEY for `brevo`
 */
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import type { RpcClient } from "../send-sms/store.ts";
import { createSendEmailHandler } from "./handler.ts";
import { selectProvider } from "./provider.ts";
import { createEmailAllowanceStore } from "./store.ts";

const env = (name: string): string => Deno.env.get(name) ?? "";

const supabase = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const selected = selectProvider({
  name: env("EMAIL_PROVIDER"),
  from: env("EMAIL_FROM") || undefined,
  resendApiKey: env("RESEND_API_KEY") || undefined,
  brevoApiKey: env("BREVO_API_KEY") || undefined,
  supabaseUrl: env("SUPABASE_URL"),
});

Deno.serve(
  createSendEmailHandler({
    secret: env("SEND_EMAIL_HOOK_SECRET") || undefined,
    provider: "provider" in selected ? selected.provider : null,
    problem: "problem" in selected ? selected.problem : undefined,
    store: createEmailAllowanceStore(supabase as unknown as RpcClient),
  }),
);

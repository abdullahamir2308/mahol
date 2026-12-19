/**
 * Edge Function `notify`: delivers one Web Push for one row of public.notifications.
 *
 * Called by the database (pg_net, header x-notify-secret) right after an insert and by the pg_cron
 * sweep for retries. It is NOT called from browsers, so it is deployed with --no-verify-jwt and
 * authenticates by the shared secret instead. Runbook: docs/runbooks/notifications.md.
 *
 * Environment (Supabase function secrets; SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected):
 *   NOTIFY_SECRET        same value as the Vault secret `notify_secret`
 *   VAPID_PUBLIC_KEY     base64url, 65 bytes
 *   VAPID_PRIVATE_KEY    base64url, 32 bytes
 *   VAPID_SUBJECT        mailto: or https: contact for push services
 */
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { vapidConfigProblem, type VapidKeys } from "../_shared/webpush.ts";
import { createNotifyHandler } from "./handler.ts";
import { createSupabaseStore, type DbClient } from "./store.ts";

const env = (name: string): string => Deno.env.get(name) ?? "";

const vapid: VapidKeys = {
  subject: env("VAPID_SUBJECT"),
  publicKey: env("VAPID_PUBLIC_KEY"),
  privateKey: env("VAPID_PRIVATE_KEY"),
};

// Checked once per cold start (sign + verify), not per request.
const configProblem = await vapidConfigProblem(vapid);

const supabase = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(
  createNotifyHandler({
    store: createSupabaseStore(supabase as unknown as DbClient),
    secret: env("NOTIFY_SECRET") || undefined,
    vapid,
    configProblem,
  }),
);

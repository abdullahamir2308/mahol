/**
 * Edge Function `purge-verifications`: removes queued host-verification files from Storage.
 *
 * Called by the database (pg_cron job mahol-purge-verifications, through pg_net, header
 * x-purge-secret), never from browsers, so it is deployed with --no-verify-jwt and authenticates by
 * the shared secret instead. Runbook: docs/runbooks/purge-verifications.md.
 *
 * Environment (Supabase function secrets; SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected):
 *   PURGE_SECRET   same value as the Vault secret `purge_secret`
 */
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { createPurgeHandler } from "./handler.ts";
import {
  createPurgeStorage,
  createPurgeStore,
  type RpcClient,
  type StorageClient,
} from "./store.ts";

const env = (name: string): string => Deno.env.get(name) ?? "";

// The service key stays in this function's environment: the database only holds a shared secret.
const supabase = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(
  createPurgeHandler({
    secret: env("PURGE_SECRET") || undefined,
    store: createPurgeStore(supabase as unknown as RpcClient),
    storage: createPurgeStorage(supabase as unknown as StorageClient),
  }),
);

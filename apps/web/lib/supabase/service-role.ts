/**
 * The ONE module in the web app that reads the Supabase secret (service-role) key and builds a
 * client with it. Server only: route handlers, server actions and the server modules listed in
 * `lib/rate-limit-server.guard.test.ts`. A client component importing this fails the Next.js build
 * ("server-only"), the guard test fails, and CI scans the client bundles for the key
 * (packages/config/ci/check-client-bundle.mjs).
 *
 * Use it only for what RLS can't express for the caller: the OTP limiter, signing verification files
 * after the moderator's audited `admin_view_verification`, and `auth.admin.deleteUser` after the
 * user's own `delete_my_account`. Every caller checks the user first with the user's own session.
 */
import "server-only";
import type { Database } from "@mahol/db";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHmac } from "node:crypto";
import { supabasePublicEnv } from "./env";

type Env = Record<string, string | undefined>;

/** The service-role (secret) key, or undefined. New-style `sb_secret_…` keys are preferred. */
export function serverSecretKey(env: Env = process.env): string | undefined {
  return env.SUPABASE_SECRET_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim() || undefined;
}

/**
 * A key for one server-side purpose, derived from the service-role key so no new secret is needed and
 * the key itself never leaves this module. null without the service-role key.
 */
export function derivedServerKey(purpose: "gate-hint", env: Env = process.env): Buffer | null {
  const key = serverSecretKey(env);
  return key ? createHmac("sha256", key).update(`mahol:${purpose}:v1`).digest() : null;
}

export type ServiceRoleClient = SupabaseClient<Database>;

const clients = new Map<string, ServiceRoleClient>();

/**
 * A privileged client (bypasses RLS), or null when no key is configured. No session, nothing
 * persisted; one instance per purpose so logs can tell them apart (`x-client-info`).
 */
export function serviceRoleClient(
  purpose: "limiter" | "verification-files" | "account-deletion",
  env: Env = process.env,
): ServiceRoleClient | null {
  const key = serverSecretKey(env);
  if (!key) return null;
  const cacheKey = `${purpose}:${key}`;
  let client = clients.get(cacheKey);
  if (!client) {
    client = createClient<Database>(supabasePublicEnv().url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { "x-client-info": `mahol-web-${purpose}` } },
    });
    clients.set(cacheKey, client);
  }
  return client;
}

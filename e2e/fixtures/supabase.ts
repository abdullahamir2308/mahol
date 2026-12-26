/**
 * Local Supabase connection details for e2e tests (Node side only; never shipped to a browser).
 * Env vars win (CI exports them); otherwise they are read from `supabase status`. These are the
 * well-known local development defaults, not production secrets.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface LocalSupabase {
  url: string;
  publishableKey: string;
  /** Admin key for test setup/cleanup (create and delete throwaway users). Node only. */
  adminKey: string;
}

/**
 * True when the suite runs against a deployed URL (staging smoke: E2E_BASE_URL set to something other
 * than localhost). There is no local Supabase stack there, so specs that need the fixtures below skip.
 */
export const REMOTE_TARGET = (() => {
  const target = process.env.E2E_BASE_URL;
  if (!target) return false;
  const host = new URL(target).hostname;
  return host !== "localhost" && host !== "127.0.0.1";
})();
export const REMOTE_SKIP_REASON =
  "needs the local Supabase stack (admin key, local Auth); skipped against a deployed E2E_BASE_URL";

let cached: LocalSupabase | undefined;

function fromStatus(): Record<string, string> {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  try {
    const out = execSync("pnpm --filter @mahol/db exec supabase status -o json --workdir ../..", {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>;
  } catch (err) {
    throw new Error(
      "e2e auth fixtures need the local Supabase stack (`pnpm db:start`).\n" + String(err),
    );
  }
}

export function localSupabase(): LocalSupabase {
  if (cached) return cached;
  let url = process.env.E2E_SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  let publishableKey =
    process.env.E2E_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  let adminKey = process.env.E2E_SUPABASE_ADMIN_KEY;
  if (!url || !publishableKey || !adminKey) {
    const status = fromStatus();
    url ??= status.API_URL;
    publishableKey ??= status.PUBLISHABLE_KEY ?? status.ANON_KEY;
    adminKey ??= status.SECRET_KEY ?? status.SERVICE_ROLE_KEY;
  }
  if (!url || !publishableKey || !adminKey) {
    throw new Error("Could not resolve local Supabase URL/keys for e2e");
  }
  cached = { url, publishableKey, adminKey };
  return cached;
}

/** The admin key may only ever be used against the local stack (never staging or production). */
export function assertLocal(url: string): void {
  const host = new URL(url).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(`e2e admin client refused: ${host} is not a local Supabase stack`);
  }
}

/** Admin client for setup and cleanup in tests only. Refuses anything but a local stack. */
export function adminClient(): SupabaseClient {
  const { url, adminKey } = localSupabase();
  assertLocal(url);
  return createClient(url, adminKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Anonymous client (publishable key), e.g. to read public plan previews. */
export function anonClient(): SupabaseClient {
  const { url, publishableKey } = localSupabase();
  return createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** A published family plan that logged-out visitors can open at /p/<id>. */
export async function findPublicFamilyPlan(): Promise<{ id: string; title: string }> {
  const anon = anonClient();
  // Lahore: the seed has plans there. Not "the soonest anywhere", which may be another spec's and go away.
  const { data: city, error } = await anon
    .from("cities")
    .select("id")
    .eq("slug", "lahore")
    .single();
  if (error) throw error;
  const { data } = await anon.rpc("list_public_plan_previews", { p_city_id: city.id, p_limit: 1 });
  const plan = (data as { id: string; title: string }[] | null)?.[0];
  if (plan) return { id: plan.id, title: plan.title };
  throw new Error("No published family plan in the seed; run `supabase db reset` locally.");
}

/** Id of a published family plan (see findPublicFamilyPlan). */
export async function findPublicFamilyPlanId(): Promise<string> {
  return (await findPublicFamilyPlan()).id;
}

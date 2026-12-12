import type { Database } from "@mahol/db";
import { createBrowserClient } from "@supabase/ssr";
import { supabasePublicEnv } from "./env";

/** Supabase client for Client Components (publishable key only; RLS applies). */
export function createSupabaseBrowserClient() {
  const { url, key } = supabasePublicEnv();
  return createBrowserClient<Database>(url, key);
}

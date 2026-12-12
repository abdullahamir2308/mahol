import { supabasePublicEnv } from "@/lib/supabase/env";
import { getPublicPlan, type Database, type MaholClient } from "@mahol/db";
import { createClient } from "@supabase/supabase-js";
import { cache } from "react";

/**
 * A Supabase client with no session at all: what a crawler or a logged-out visitor is. Used for link
 * previews (page metadata and the OG image), which must never depend on who is looking, so a signed-in
 * user's cookies can't change what WhatsApp shows. Publishable key only.
 */
export function createAnonClient(): MaholClient {
  const { url, key } = supabasePublicEnv();
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** The logged-out view of a plan, fetched once per request even if metadata and page both ask. */
export const getAnonPublicPlan = cache((planId: string) =>
  getPublicPlan(createAnonClient(), planId),
);

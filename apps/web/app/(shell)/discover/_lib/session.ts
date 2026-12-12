import { getSessionUser, requireOnboardedUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** The signed-in user (or null) for Discover's server action. RLS still decides what they see. */
export async function getViewer() {
  const [supabase, user] = await Promise.all([createSupabaseServerClient(), getSessionUser()]);
  return { supabase, user };
}

/**
 * Like `getViewer`, but signed-out visitors go to sign-in and unfinished profiles to onboarding,
 * both coming back to `next` afterwards (W1.4 contract).
 */
export async function requireViewer(next: string) {
  const [supabase, { user }] = await Promise.all([
    createSupabaseServerClient(),
    requireOnboardedUser(next),
  ]);
  return { supabase, user };
}

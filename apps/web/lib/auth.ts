import type { TableRow } from "@mahol/db";
import type { User } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { onboardingPath, PATHNAME_HEADER, safeNextPath, signInPath } from "./auth-paths";
import { isProfileOnboarded } from "./auth-profile";
import { createSupabaseServerClient } from "./supabase/server";

/**
 * Server-side auth helpers for Server Components, Server Actions and Route Handlers (W1.4).
 * All of them act as the signed-in user with the publishable key; RLS applies.
 *
 *   const user = await getSessionUser();                       // User | null
 *   const user = await requireUser("/plans");                  // else -> /sign-in?next=/plans
 *   const { user, profile } = await requireOnboardedUser(`/p/${id}`); // else -> sign-in or onboarding
 *   const profile = await getMyProfile();                      // own `profiles` row | null
 *
 * `nextPath` is where to come back to; when omitted, the current path (set by the proxy) is used.
 */

export type MyProfile = TableRow<"profiles">;

/** The signed-in user, verified with Supabase Auth (not just decoded from the cookie). Cached per request. */
export const getSessionUser = cache(async (): Promise<User | null> => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error) return null;
  return data.user ?? null;
});

/**
 * The signed-in user's own `profiles` row (owner-only via RLS), or null when logged out.
 * Use this for one's own data: `get_public_profiles` returns nothing for users who haven't onboarded.
 */
export const getMyProfile = cache(async (): Promise<MyProfile | null> => {
  const user = await getSessionUser();
  if (!user) return null;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();
  if (error) throw new Error(`Could not load profile: ${error.message}`);
  return data;
});

/** Path + query of the current request (set by proxy.ts), validated. */
export async function currentPath(): Promise<string | undefined> {
  const value = (await headers()).get(PATHNAME_HEADER);
  return value ? safeNextPath(value) : undefined;
}

/** Returns the user or redirects to `/sign-in?next=<nextPath>`. */
export async function requireUser(nextPath?: string): Promise<User> {
  const user = await getSessionUser();
  if (!user) redirect(signInPath(nextPath ?? (await currentPath())));
  return user;
}

/** Returns the user and their completed profile, or redirects to sign-in / onboarding. */
export async function requireOnboardedUser(
  nextPath?: string,
): Promise<{ user: User; profile: MyProfile }> {
  const next = nextPath ?? (await currentPath());
  const user = await requireUser(next);
  const profile = await getMyProfile();
  if (!profile || !isProfileOnboarded(profile)) redirect(onboardingPath(next));
  return { user, profile };
}

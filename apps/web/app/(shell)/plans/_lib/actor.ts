import { getMyProfile, getSessionUser, type MyProfile } from "@/lib/auth";
import { isProfileOnboarded } from "@/lib/auth-profile";
import { enforceAccountGate } from "@/lib/auth-profile-enforce";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { MaholClient } from "@mahol/db";
import type { User } from "@supabase/supabase-js";

export type ActorFailure = "not_authenticated" | "profile_incomplete";

export type Actor =
  | { ok: true; user: User; profile: MyProfile; client: MaholClient }
  | { ok: false; code: ActorFailure };

/**
 * Who is calling a server action. Actions answer with a result instead of redirecting, so the form
 * that called them can show a message or send the person to sign-in and back. Everything the action
 * then reads or writes goes through `client`, which acts as this user: RLS applies.
 */
export async function getActor(): Promise<Actor> {
  const user = await getSessionUser();
  if (!user) return { ok: false, code: "not_authenticated" };
  const profile = await getMyProfile();
  if (!profile || !isProfileOnboarded(profile)) return { ok: false, code: "profile_incomplete" };
  // Actions can be posted without rendering a layout, so each checks the account gate itself.
  await enforceAccountGate();
  const client: MaholClient = await createSupabaseServerClient();
  return { ok: true, user, profile, client };
}

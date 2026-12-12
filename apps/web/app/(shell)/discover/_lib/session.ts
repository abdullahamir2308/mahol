import { createSupabaseServerClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";

/**
 * The signed-in user for Discover and its server action.
 *
 * TODO(W1.4): replace with `requireOnboardedUser(next)` from "@/lib/auth" once the auth workstream is on
 * main. Until then this reads the session directly (RLS still decides what the user can see).
 */
export async function getViewer() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

/** Like `getViewer`, but sends signed-out visitors to sign-in and back to `next` afterwards. */
export async function requireViewer(next: string) {
  const { supabase, user } = await getViewer();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(next)}`);
  return { supabase, user };
}

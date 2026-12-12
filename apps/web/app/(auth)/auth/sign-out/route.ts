import { NextResponse, type NextRequest } from "next/server";
import { ONBOARDED_COOKIE } from "../../../../lib/auth-paths";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * POST /auth/sign-out: ends the session (this device) and returns to the landing page.
 * Use a plain form so it works without client JavaScript:
 *   <form action="/auth/sign-out" method="post"><button>…</button></form>
 */
export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut({ scope: "local" });
  const response = NextResponse.redirect(new URL("/", request.url), 303);
  response.cookies.delete(ONBOARDED_COOKIE);
  return response;
}

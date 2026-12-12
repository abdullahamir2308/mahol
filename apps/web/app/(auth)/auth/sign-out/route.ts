import { NextResponse, type NextRequest } from "next/server";
import { ONBOARDED_COOKIE } from "../../../../lib/auth-paths";
import { withRequestContext } from "../../../../lib/log";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * POST /auth/sign-out: ends the session (this device) and returns to the landing page.
 * Use <SignOutButton> from app/(auth)/_components/sign-out-button.tsx (it also resets analytics),
 * or a plain <form action="/auth/sign-out" method="post">.
 */
export const POST = withRequestContext("/auth/sign-out", async (request: NextRequest) => {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut({ scope: "local" });
  const response = NextResponse.redirect(new URL("/", request.url), 303);
  response.cookies.delete(ONBOARDED_COOKIE);
  return response;
});

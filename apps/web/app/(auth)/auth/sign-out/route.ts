import { NextResponse, type NextRequest } from "next/server";
import { ONBOARDED_COOKIE } from "../../../../lib/auth-paths";
import { logger, withRequestContext } from "../../../../lib/log";
import { PUSH_DEVICE_COOKIE, readPushDeviceCookie } from "../../../../lib/push/device-cookie";
import { deletePushSubscription } from "../../../../lib/push/server";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * POST /auth/sign-out: ends the session (this device) and returns to the landing page.
 * Use <SignOutButton> from app/(auth)/_components/sign-out-button.tsx (it also resets analytics and
 * unsubscribes the browser), or a plain <form action="/auth/sign-out" method="post">.
 *
 * Before the session ends, this device's push subscription row is deleted server-side (the endpoint
 * comes from the httpOnly cookie set when it was saved), so a shared phone stops getting the previous
 * person's notifications even if the page's JavaScript never ran. Best effort: never blocks sign-out.
 */
export const POST = withRequestContext("/auth/sign-out", async (request: NextRequest) => {
  const supabase = await createSupabaseServerClient();
  const endpoint = readPushDeviceCookie(request.cookies.get(PUSH_DEVICE_COOKIE)?.value);
  if (endpoint) {
    try {
      const { data } = await supabase.auth.getUser();
      if (data.user) await deletePushSubscription(supabase, data.user.id, endpoint);
    } catch {
      logger.warn("auth.sign_out.push_cleanup_failed", {});
    }
  }
  await supabase.auth.signOut({ scope: "local" });
  const response = NextResponse.redirect(new URL("/", request.url), 303);
  response.cookies.delete(ONBOARDED_COOKIE);
  response.cookies.delete(PUSH_DEVICE_COOKIE);
  return response;
});

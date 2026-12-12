import { isLocale, LOCALE_COOKIE } from "@mahol/i18n";
import { NextResponse, type NextRequest } from "next/server";
import { localeCookie } from "../../../../i18n/locale-form";
import { getMyProfile, getSessionUser } from "../../../../lib/auth";
import {
  ONBOARDED_COOKIE,
  onboardingPath,
  safeNextPath,
  signInPath,
} from "../../../../lib/auth-paths";
import { isProfileOnboarded, onboardedCookieOptions } from "../../../../lib/auth-profile";
import { bindUser, withRequestContext } from "../../../../lib/log";

export const dynamic = "force-dynamic";

/**
 * GET /auth/continue?next=<path>: where the sign-in form sends people after the code is verified.
 * Not signed in -> sign-in; not onboarded -> /onboarding?next=; otherwise -> next (default /discover).
 */
export const GET = withRequestContext("/auth/continue", async (request: NextRequest) => {
  const next = safeNextPath(request.nextUrl.searchParams.get("next"));
  const to = (path: string) => NextResponse.redirect(new URL(path, request.url), 303);

  const user = await getSessionUser();
  if (!user) return to(signInPath(next));
  await bindUser(user.id);

  const profile = await getMyProfile();
  if (!profile || !isProfileOnboarded(profile)) return to(onboardingPath(next));

  const response = to(next);
  response.cookies.set(ONBOARDED_COOKIE, user.id, onboardedCookieOptions());
  // Returning user on a new device: use the language saved in their profile unless they picked one here.
  if (!request.cookies.get(LOCALE_COOKIE) && isLocale(profile.locale)) {
    response.cookies.set(localeCookie(profile.locale));
  }
  return response;
});

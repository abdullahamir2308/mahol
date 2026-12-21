import { NextResponse, type NextRequest } from "next/server";
import {
  isOnboardingPath,
  isPublicPath,
  ONBOARDED_COOKIE,
  onboardingPath,
  PATHNAME_HEADER,
  signInPath,
} from "./lib/auth-paths";
import { isProfileOnboarded, ONBOARDING_COLUMNS, onboardedCookieOptions } from "./lib/auth-profile";
import { REQUEST_ID_HEADER, resolveRequestId } from "./lib/log/context";
import { updateSession } from "./lib/supabase/proxy";

/**
 * Auth proxy (Next 16 renamed `middleware` to `proxy`).
 *  1. Refreshes the Supabase session cookies on every page/API request.
 *  2. Public routes (/, /p/<id>, /sign-in, /auth/*, /api/*) pass through.
 *  3. Everything else needs a session: logged-out users go to /sign-in?next=<path> so a deep link
 *     comes back to the same page after sign-in.
 *  4. Signed-in users who haven't finished onboarding go to /onboarding?next=<path>.
 *  5. Every response (redirects too) carries an `x-request-id`, also forwarded to the app
 *     (docs/runbooks/oncall.md, "Request ids").
 * The Content-Security-Policy is not set here: it is static, so next.config.ts `headers()` sends it
 * (no per-request nonce; a nonce would force dynamic rendering, see lib/security/headers.ts).
 * The database (RLS) remains the real access control; this only routes people.
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const here = `${pathname}${search}`;
  const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER));
  const session = await updateSession(request);

  // Built after updateSession so refreshed auth cookies are forwarded to Server Components.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(PATHNAME_HEADER, here);
  requestHeaders.set(REQUEST_ID_HEADER, requestId); // handlers and server actions log with it
  const finish = <T extends NextResponse>(response: T): T => {
    response.headers.set(REQUEST_ID_HEADER, requestId); // the browser and support can quote it
    return session.applyTo(response);
  };
  const pass = () => finish(NextResponse.next({ request: { headers: requestHeaders } }));
  const redirectTo = (path: string) =>
    finish(NextResponse.redirect(new URL(path, request.url), 307));

  if (isPublicPath(pathname)) return pass();
  if (!session.userId) return redirectTo(signInPath(here));
  if (isOnboardingPath(pathname)) return pass();

  // Cheap path: the onboarded hint is set once S3 is complete (value = user id).
  if (request.cookies.get(ONBOARDED_COOKIE)?.value === session.userId) return pass();

  const { data: profile, error } = await session.supabase
    .from("profiles")
    .select(ONBOARDING_COLUMNS)
    .eq("id", session.userId)
    .maybeSingle();
  // If the profile can't be read (outage), let the page render: RLS still guards every query.
  if (error) return pass();
  if (!isProfileOnboarded(profile)) return redirectTo(onboardingPath(here));

  const response = pass();
  response.cookies.set(ONBOARDED_COOKIE, session.userId, onboardedCookieOptions());
  return response;
}

export const config = {
  matcher: [
    // Everything except build assets, image optimisation and static files with an extension.
    "/((?!_next/static|_next/image|.*\\.(?:ico|png|jpg|jpeg|gif|svg|webp|avif|webmanifest|js|css|txt|xml|html|woff2?|map)$).*)",
  ],
};

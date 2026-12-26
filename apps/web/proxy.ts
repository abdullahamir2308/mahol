import { NextResponse, type NextRequest } from "next/server";
import {
  ACCOUNT_DELETED_PATH,
  accountStatusPath,
  consentPath,
  GATE_COOKIE,
  isOnboardingPath,
  isPublicPath,
  needsAccountGate,
  ONBOARDED_COOKIE,
  onboardingPath,
  PATHNAME_HEADER,
  signInPath,
} from "./lib/auth-paths";
import { isProfileOnboarded, ONBOARDING_COLUMNS, onboardedCookieOptions } from "./lib/auth-profile";
import {
  gateCookieOptions,
  gateHint,
  gateHintIsFor,
  readAccountGate,
} from "./lib/auth-profile-gate";
import { REQUEST_ID_HEADER, resolveRequestId } from "./lib/log/context";
import { updateSession } from "./lib/supabase/proxy";

/**
 * Auth proxy (Next 16 renamed `middleware` to `proxy`).
 *  1. Refreshes the Supabase session cookies on every page/API request.
 *  2. Public routes (/, /sign-in, /terms, /auth/*, /api/*, /share/*) pass through; so does /p/<id>
 *     when nobody is signed in.
 *  3. Everything else needs a session: logged-out users go to /sign-in?next=<path> so a deep link
 *     comes back to the same page after sign-in.
 *  4. The account gate (Phase 2.5, G4), for every signed-in request except the gate's own screens and
 *     the data export: suspended and banned people go to /account-status, deleted accounts to the
 *     "deleted" page, and people who haven't accepted the current terms to /consent?next=<path>
 *     (new accounts accept them inside onboarding). The answer comes from the database
 *     (`get_my_account_status`) and is remembered for GATE_HINT_SECONDS in the `mahol-gate` cookie, so
 *     it costs no round trip on most requests (bound and reasoning: lib/auth-profile-gate.ts).
 *  5. Signed-in users who haven't finished onboarding go to /onboarding?next=<path>.
 *  6. Every response (redirects too) carries an `x-request-id`, also forwarded to the app
 *     (docs/runbooks/oncall.md, "Request ids").
 * The Content-Security-Policy is not set here: it is static, so next.config.ts `headers()` sends it
 * (no per-request nonce; a nonce would force dynamic rendering, see lib/security/headers.ts).
 * The database (RLS) remains the real access control; this only routes people. The shell and admin
 * layouts check the gate again on their own (lib/auth-profile-enforce.ts), so a skipped or failed
 * proxy read never leaves them open.
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const here = `${pathname}${search}`;
  const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER));
  const session = await updateSession(request);

  const finish = <T extends NextResponse>(response: T): T => {
    response.headers.set(REQUEST_ID_HEADER, requestId); // the browser and support can quote it
    return session.applyTo(response);
  };

  // Built when a response is made, after updateSession (so refreshed auth cookies are forwarded to
  // Server Components) and after the gate may have set its hint on the request.
  const pass = () => {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set(PATHNAME_HEADER, here);
    requestHeaders.set(REQUEST_ID_HEADER, requestId); // handlers and server actions log with it
    return finish(NextResponse.next({ request: { headers: requestHeaders } }));
  };
  const redirectTo = (path: string) =>
    finish(NextResponse.redirect(new URL(path, request.url), 307));

  if (!session.userId) {
    return isPublicPath(pathname) ? pass() : redirectTo(signInPath(here));
  }
  const userId = session.userId;

  // The gate's own screens, the data export, and public routes that aren't signed-in pages.
  if (!needsAccountGate(pathname)) return pass();

  // Account gate. A fresh hint skips the database; otherwise one RPC answers both questions.
  // `accepted` stays null when the database can't be read: the request goes on (the layouts check
  // again and fail closed) rather than locking everyone out of a page the database would still serve.
  let accepted: boolean | null = true;
  let hint: string | null = null;
  if (!gateHintIsFor(request.cookies.get(GATE_COOKIE)?.value, userId)) {
    const gate = await readAccountGate(session.supabase);
    if (!gate) {
      accepted = null;
    } else if (gate.route === "account-status") {
      return redirectTo(accountStatusPath(here));
    } else if (gate.route === "account-deleted") {
      return redirectTo(ACCOUNT_DELETED_PATH);
    } else {
      accepted = gate.route === "ok";
      if (accepted) hint = gateHint(userId, gate.legalVersion);
    }
  }

  // The hint is written on the request too, so this request's layouts see it and don't ask again.
  const withHint = (response: NextResponse) => {
    if (hint) response.cookies.set(GATE_COOKIE, hint, gateCookieOptions());
    return response;
  };
  if (hint) request.cookies.set(GATE_COOKIE, hint);

  // New accounts accept the terms inside onboarding, so onboarding itself needs no acceptance.
  if (isOnboardingPath(pathname)) return withHint(pass());

  // Cheap path: the onboarded hint is set once S3 is complete (value = user id).
  let onboardedNow = false;
  if (request.cookies.get(ONBOARDED_COOKIE)?.value !== userId) {
    const { data: profile, error } = await session.supabase
      .from("profiles")
      .select(ONBOARDING_COLUMNS)
      .eq("id", userId)
      .maybeSingle();
    // If the profile can't be read (outage), let the page render: RLS still guards every query.
    if (error) return withHint(pass());
    if (!isProfileOnboarded(profile)) return redirectTo(onboardingPath(here));
    onboardedNow = true;
  }

  // Onboarded but not accepted (an account from before the terms existed, or a new version).
  if (accepted === false) return redirectTo(consentPath(here));

  const response = withHint(pass());
  if (onboardedNow) response.cookies.set(ONBOARDED_COOKIE, userId, onboardedCookieOptions());
  return response;
}

export const config = {
  matcher: [
    // Everything except build assets, image optimisation and static files with an extension.
    "/((?!_next/static|_next/image|.*\\.(?:ico|png|jpg|jpeg|gif|svg|webp|avif|webmanifest|js|css|txt|xml|html|woff2?|map)$).*)",
  ],
};

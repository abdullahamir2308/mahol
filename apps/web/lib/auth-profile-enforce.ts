import { accountGateRoute } from "@mahol/core";
import { getMyAccountStatus } from "@mahol/db";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { currentPath, getMyProfile, getSessionUser } from "./auth";
import {
  ACCOUNT_DELETED_PATH,
  accountStatusPath,
  consentPath,
  GATE_COOKIE,
  onboardingPath,
} from "./auth-paths";
import { isProfileOnboarded } from "./auth-profile";
import { gateHintIsFor, readAccountGate } from "./auth-profile-gate";
import { createSupabaseServerClient } from "./supabase/server";

/**
 * The account gate for Server Components (Phase 2.5, G4): the second line behind proxy.ts. The shell
 * and admin layouts call it, so a request that got past the proxy without being checked (the proxy
 * couldn't read the database, or was skipped) still can't show a signed-in page to someone who is
 * paused, banned, or hasn't accepted the current terms.
 *
 * A fresh `mahol-gate` hint costs nothing (the proxy sets it on the request it just verified).
 * Without one this reads the database once and FAILS CLOSED: if the answer can't be read it throws,
 * and the error page is shown instead of the page. Signed-out visitors are left to the page's own
 * sign-in redirect.
 */
export async function enforceAccountGate(): Promise<void> {
  const user = await getSessionUser();
  if (!user) return;
  const jar = await cookies();
  if (gateHintIsFor(jar.get(GATE_COOKIE)?.value, user.id)) return;

  const route = accountGateRoute(await getMyAccountStatus(await createSupabaseServerClient()));
  if (route === "ok") return;
  const here = await currentPath();
  if (route === "account-status") redirect(accountStatusPath(here));
  if (route === "account-deleted") redirect(ACCOUNT_DELETED_PATH);
  // Not accepted yet: new accounts do that inside onboarding, everyone else on the consent screen.
  const profile = await getMyProfile();
  redirect(isProfileOnboarded(profile) ? consentPath(here) : onboardingPath(here));
}

/**
 * The same question for API routes, which answer with a status instead of a redirect. False when the
 * account may not pass or the answer can't be read. True for signed-out callers, whom the route
 * refuses itself.
 */
export async function passesAccountGate(): Promise<boolean> {
  const user = await getSessionUser();
  if (!user) return true;
  const jar = await cookies();
  if (gateHintIsFor(jar.get(GATE_COOKIE)?.value, user.id)) return true;
  const gate = await readAccountGate(await createSupabaseServerClient());
  return gate?.route === "ok";
}

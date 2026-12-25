"use server";

import { firstErrorByField, onboardingSubmitSchema, safeNextPath } from "@mahol/core";
import { completeOnboarding as completeOnboardingRpc, MaholDbError } from "@mahol/db";
import { LEGAL_TEXT_VERSION } from "@mahol/i18n/legal";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { localeCookie } from "../../i18n/locale-form";
import { trackServer } from "../../lib/analytics/server";
import { getSessionUser } from "../../lib/auth";
import { GATE_COOKIE, ONBOARDED_COOKIE, onboardingPath, signInPath } from "../../lib/auth-paths";
import { onboardedCookieOptions } from "../../lib/auth-profile";
import { gateCookieOptions, gateHint } from "../../lib/auth-profile-gate";
import { bindUser, logger, withActionContext } from "../../lib/log";
import { createSupabaseServerClient } from "../../lib/supabase/server";
import { onboardingErrorsFromDb, toOnboardingErrors, type OnboardingErrors } from "./errors";

export interface OnboardingActionResult {
  errors: OnboardingErrors;
}

/**
 * Saves S3 onboarding for the signed-in user and redirects to `next`. Validates with the shared zod
 * schema (never trust the client), then calls the `complete_onboarding` RPC, which checks the same
 * rules again and writes the profile, the interests and the acceptance of the terms (the version the
 * person was shown) in one transaction. Under-18 answers, an unticked box and an outdated version are
 * rejected before or inside it, and nothing is written.
 */
export async function completeOnboarding(
  input: unknown,
  rawNext: unknown,
): Promise<OnboardingActionResult> {
  // redirect() throws, so it happens outside the logging wrapper (a redirect is not an error).
  const result = await saveOnboarding(input, rawNext);
  if ("redirectTo" in result) redirect(result.redirectTo);
  return result;
}

const saveOnboarding = withActionContext(
  "completeOnboarding",
  async (
    input: unknown,
    rawNext: unknown,
  ): Promise<OnboardingActionResult | { redirectTo: string }> => {
    const next = safeNextPath(rawNext);
    const user = await getSessionUser();
    if (!user) return { redirectTo: signInPath(onboardingPath(next)) };
    await bindUser(user.id);

    const parsed = onboardingSubmitSchema.safeParse(input);
    if (!parsed.success) return { errors: toOnboardingErrors(firstErrorByField(parsed.error)) };
    // `data.legalVersion` is the version the person ticked the box for; the RPC records it.
    const data = parsed.data;

    // Never record an acceptance of a text this build doesn't show (docs/runbooks/deploy.md, "Terms").
    if (data.legalVersion !== LEGAL_TEXT_VERSION) {
      logger.error("legal.text_version_mismatch", {
        published: data.legalVersion,
        compiled: LEGAL_TEXT_VERSION,
      });
      return { errors: { form: "save_failed" } };
    }

    const supabase = await createSupabaseServerClient();
    try {
      await completeOnboardingRpc(supabase, data);
    } catch (error) {
      if (!(error instanceof MaholDbError)) throw error;
      if (error.code === "not_authenticated") {
        return { redirectTo: signInPath(onboardingPath(next)) };
      }
      return { errors: onboardingErrorsFromDb(error.code, error.details) };
    }

    const cookieStore = await cookies();
    cookieStore.set(localeCookie(data.locale));
    cookieStore.set(ONBOARDED_COOKIE, user.id, onboardedCookieOptions());
    // complete_onboarding needs an active account and recorded the acceptance in the same transaction,
    // so the hint of the account gate is true right now (lib/auth-profile-gate.ts).
    const hint = gateHint(user.id, data.legalVersion);
    if (hint) cookieStore.set(GATE_COOKIE, hint, gateCookieOptions());

    const { data: city } = await supabase
      .from("cities")
      .select("slug")
      .eq("id", data.cityId)
      .maybeSingle();
    const userId = user.id;
    const interestsCount = data.interestIds.length;
    after(() =>
      trackServer(userId, "onboarding_completed", {
        city: city?.slug ?? "unknown",
        interests_count: interestsCount,
      }),
    );
    return { redirectTo: next };
  },
);

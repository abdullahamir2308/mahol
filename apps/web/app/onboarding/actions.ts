"use server";

import { firstErrorByField, onboardingSchema, safeNextPath } from "@mahol/core";
import { cookies } from "next/headers";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { localeCookie } from "../../i18n/locale-form";
import { trackServer } from "../../lib/analytics/server";
import { getSessionUser } from "../../lib/auth";
import { ONBOARDED_COOKIE, onboardingPath, signInPath } from "../../lib/auth-paths";
import { onboardedCookieOptions } from "../../lib/auth-profile";
import { bindUser, withActionContext } from "../../lib/log";
import { createSupabaseServerClient } from "../../lib/supabase/server";
import { toOnboardingErrors, type OnboardingErrors } from "./errors";

export interface OnboardingActionResult {
  errors: OnboardingErrors;
}

/**
 * Saves S3 onboarding for the signed-in user and redirects to `next`. Validates again with the
 * shared zod schema (never trust the client). Under-18 answers fail validation, so nothing is saved.
 * Writes go to the user's own `profiles` / `user_interests` rows under RLS; interests are written
 * first and the profile last, so a half-finished save never looks onboarded.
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

    const parsed = onboardingSchema.safeParse(input);
    if (!parsed.success) return { errors: toOnboardingErrors(firstErrorByField(parsed.error)) };
    const data = parsed.data;

    const supabase = await createSupabaseServerClient();

    const [{ data: current }, { data: city }, { data: interests }] = await Promise.all([
      supabase.from("profiles").select("gender").eq("id", user.id).maybeSingle(),
      supabase
        .from("cities")
        .select("id, slug")
        .eq("id", data.cityId)
        .eq("is_live", true)
        .maybeSingle(),
      supabase.from("interests").select("id").in("id", data.interestIds),
    ]);
    if (!current) return { errors: { form: "save_failed" } };
    if (current.gender && current.gender !== data.gender)
      return { errors: { gender: "gender_locked" } };
    if (!city) return { errors: { cityId: "city_required" } };
    if ((interests?.length ?? 0) !== data.interestIds.length) {
      return { errors: { interestIds: "interests_min" } };
    }

    const { error: addError } = await supabase.from("user_interests").upsert(
      data.interestIds.map((interest_id) => ({ user_id: user.id, interest_id })),
      { onConflict: "user_id,interest_id", ignoreDuplicates: true },
    );
    if (addError) return { errors: { form: "save_failed" } };
    const { error: removeError } = await supabase
      .from("user_interests")
      .delete()
      .eq("user_id", user.id)
      .not("interest_id", "in", `(${data.interestIds.join(",")})`);
    if (removeError) return { errors: { form: "save_failed" } };

    const { error: profileError } = await supabase
      .from("profiles")
      .update({
        first_name: data.firstName,
        last_initial: data.lastInitial,
        gender: data.gender,
        is_18_confirmed: true,
        city_id: data.cityId,
        locale: data.locale,
      })
      .eq("id", user.id);
    if (profileError) {
      if (profileError.message === "gender_locked") return { errors: { gender: "gender_locked" } };
      if (profileError.message === "under_18") return { errors: { isAdult: "under_18" } };
      return { errors: { form: "save_failed" } };
    }

    const cookieStore = await cookies();
    cookieStore.set(localeCookie(data.locale));
    cookieStore.set(ONBOARDED_COOKIE, user.id, onboardedCookieOptions());
    const userId = user.id;
    const interestsCount = data.interestIds.length;
    after(() =>
      trackServer(userId, "onboarding_completed", {
        city: city.slug,
        interests_count: interestsCount,
      }),
    );
    return { redirectTo: next };
  },
);

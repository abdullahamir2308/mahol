import type { TableRow } from "@mahol/db";

/** Own-profile columns that onboarding fills in (S3). */
export const ONBOARDING_COLUMNS = "first_name, last_initial, gender, is_18_confirmed, city_id";

export type OnboardingProfileFields = Pick<
  TableRow<"profiles">,
  "first_name" | "last_initial" | "gender" | "is_18_confirmed" | "city_id"
>;

/**
 * True once S3 is finished: name, initial, gender, 18+ confirmed and city. The database's own
 * notion ("onboarded" for get_public_profiles and join_plan) is a subset of this, so anyone this
 * accepts can use every Phase 1 feature.
 */
export function isProfileOnboarded(profile: OnboardingProfileFields | null | undefined): boolean {
  return Boolean(
    profile &&
    profile.first_name &&
    profile.last_initial &&
    profile.gender &&
    profile.is_18_confirmed &&
    profile.city_id,
  );
}

/** Cookie options for the onboarded routing hint (value = user id). */
export function onboardedCookieOptions() {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 30,
  } as const;
}

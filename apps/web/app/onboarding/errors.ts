import type { OnboardingField } from "@mahol/core";

/** Codes the onboarding form can show (`onboarding.errors.<code>` in the catalogs). */
export const ONBOARDING_ERROR_CODES = [
  "first_name_required",
  "first_name_too_long",
  "first_name_invalid",
  "last_initial_required",
  "last_initial_invalid",
  "gender_required",
  "gender_locked",
  "age_required",
  "under_18",
  "city_required",
  "interests_min",
  "interests_max",
  "language_required",
  "save_failed",
  "network",
] as const;

export type OnboardingErrorCode = (typeof ONBOARDING_ERROR_CODES)[number];
export type OnboardingErrors = Partial<Record<OnboardingField | "form", OnboardingErrorCode>>;

const KNOWN = new Set<string>(ONBOARDING_ERROR_CODES);

/** Unknown codes (e.g. zod's own "Invalid UUID") fall back to a per-field default. */
export function toOnboardingErrors(raw: Partial<Record<string, string>>): OnboardingErrors {
  const fallback: Record<string, OnboardingErrorCode> = {
    firstName: "first_name_invalid",
    lastInitial: "last_initial_invalid",
    gender: "gender_required",
    isAdult: "age_required",
    cityId: "city_required",
    interestIds: "interests_min",
    locale: "language_required",
  };
  const out: OnboardingErrors = {};
  for (const [field, code] of Object.entries(raw)) {
    if (!code) continue;
    const key = field as keyof OnboardingErrors;
    out[key] = KNOWN.has(code) ? (code as OnboardingErrorCode) : (fallback[field] ?? "save_failed");
  }
  return out;
}

const DB_FIELD: Record<string, [keyof OnboardingErrors, OnboardingErrorCode]> = {
  first_name: ["firstName", "first_name_invalid"],
  last_initial: ["lastInitial", "last_initial_invalid"],
  gender: ["gender", "gender_required"],
  city: ["cityId", "city_required"],
  interests: ["interestIds", "interests_min"],
  locale: ["locale", "language_required"],
};

/** Maps a `complete_onboarding` error (code + details) to form errors. */
export function onboardingErrorsFromDb(code: string, details: string | null): OnboardingErrors {
  if (code === "under_18") return { isAdult: "under_18" };
  if (code === "gender_locked") return { gender: "gender_locked" };
  if (code === "invalid_input" && details && DB_FIELD[details]) {
    const [field, error] = DB_FIELD[details];
    return { [field]: error };
  }
  return { form: "save_failed" };
}

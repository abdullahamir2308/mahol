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

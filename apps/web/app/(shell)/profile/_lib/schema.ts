import { firstErrorByField, profileBasicsSchema } from "@mahol/core";
import { z } from "zod";

/** Database limit on `profiles.bio`. */
export const BIO_MAX = 500;

/**
 * What a person can change about themselves on S9: the basics from onboarding (first name, last
 * initial, city, language) plus a short bio. Gender is deliberately not here: it is locked once set
 * (the database refuses to change it, and this schema would drop it anyway).
 */
export const profileEditSchema = profileBasicsSchema.extend({
  bio: z
    .string()
    .nullish()
    .transform((value) => {
      const text = (value ?? "").normalize("NFC").trim();
      return text === "" ? null : text;
    })
    .pipe(z.string().max(BIO_MAX, { error: "bio_too_long" }).nullable()),
});

export type ProfileEditInput = z.input<typeof profileEditSchema>;
export type ProfileEdit = z.output<typeof profileEditSchema>;
export type ProfileEditField = keyof ProfileEditInput;

export const PROFILE_ERROR_CODES = [
  "first_name_required",
  "first_name_too_long",
  "first_name_invalid",
  "last_initial_required",
  "last_initial_invalid",
  "city_required",
  "city_closed",
  "language_required",
  "bio_too_long",
  "save_failed",
  "network",
  "not_authenticated",
] as const;
export type ProfileErrorCode = (typeof PROFILE_ERROR_CODES)[number];
export type ProfileErrors = Partial<Record<ProfileEditField | "form", ProfileErrorCode>>;

const FALLBACK: Record<ProfileEditField, ProfileErrorCode> = {
  firstName: "first_name_invalid",
  lastInitial: "last_initial_invalid",
  cityId: "city_required",
  locale: "language_required",
  bio: "bio_too_long",
};

/** First error code per field; a raw zod message we have no words for falls back to a sensible one. */
export function profileErrorsFrom(error: z.ZodError): ProfileErrors {
  const raw = firstErrorByField<ProfileEditField>(error);
  const out: ProfileErrors = {};
  for (const [field, code] of Object.entries(raw) as [ProfileEditField, string][]) {
    out[field] = (PROFILE_ERROR_CODES as readonly string[]).includes(code)
      ? (code as ProfileErrorCode)
      : (FALLBACK[field] ?? "save_failed");
  }
  return out;
}

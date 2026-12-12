import { z } from "zod";
import { uuidSchema } from "../ids";

/**
 * Profile field schemas shared by onboarding (S3, W1.4) and profile edit (S9, W1.6).
 * Every error message is a stable code; the web app maps it to `onboarding.errors.<code>`.
 * Limits mirror the database checks in supabase/migrations/*_profiles.sql.
 */

export const FIRST_NAME_MAX = 50;
export const MIN_INTERESTS = 3;
export const MAX_INTERESTS = 20;

export const GENDERS = ["male", "female"] as const;
export const PROFILE_LOCALES = ["en", "ur"] as const;

export type Gender = (typeof GENDERS)[number];
export type ProfileLocale = (typeof PROFILE_LOCALES)[number];

/** Letters in any script (Latin, Urdu, ...), combining marks, spaces, apostrophes, hyphens, dots. */
const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u;

export const firstNameSchema = z
  .string({ error: "first_name_required" })
  .transform((v) => v.normalize("NFC").trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(1, { error: "first_name_required" })
      .max(FIRST_NAME_MAX, { error: "first_name_too_long" })
      .regex(NAME_RE, { error: "first_name_invalid" }),
  );

/** Exactly one letter. Latin letters are upper-cased ("k" -> "K"). */
export const lastInitialSchema = z
  .string({ error: "last_initial_required" })
  .transform((v) => v.normalize("NFC").trim())
  .pipe(
    z
      .string()
      .min(1, { error: "last_initial_required" })
      .regex(/^\p{L}$/u, { error: "last_initial_invalid" })
      .transform((v) => v.toLocaleUpperCase("en")),
  );

export const genderSchema = z.enum(GENDERS, { error: "gender_required" });

export const profileLocaleSchema = z.enum(PROFILE_LOCALES, { error: "language_required" });

export const cityIdSchema = z.uuid({ error: "city_required" });

/** At least three distinct interests (S3); duplicates are removed before counting. */
export const interestIdsSchema = z
  .array(uuidSchema, { error: "interests_min" })
  .transform((ids) => [...new Set(ids)])
  .pipe(
    z
      .array(z.string())
      .min(MIN_INTERESTS, { error: "interests_min" })
      .max(MAX_INTERESTS, { error: "interests_max" }),
  );

/**
 * "Are you 18 or older?" Unanswered (null/undefined) -> `age_required`; "No" -> `under_18`.
 * Under-18 users are blocked: the profile is never completed (docs/00-overview.md §1.3).
 */
export const adultConfirmationSchema = z
  .boolean({ error: "age_required" })
  .refine((v) => v, { error: "under_18" });

/** The editable basics of one's own profile (S9 self-edit). Gender is not editable once set. */
export const profileBasicsSchema = z.object({
  firstName: firstNameSchema,
  lastInitial: lastInitialSchema,
  cityId: cityIdSchema,
  locale: profileLocaleSchema,
});

export type ProfileBasicsInput = z.input<typeof profileBasicsSchema>;
export type ProfileBasics = z.output<typeof profileBasicsSchema>;

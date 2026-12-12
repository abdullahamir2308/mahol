import { z } from "zod";
import {
  adultConfirmationSchema,
  cityIdSchema,
  firstNameSchema,
  genderSchema,
  interestIdsSchema,
  lastInitialSchema,
  profileLocaleSchema,
} from "./profile-basics";

/**
 * S3 onboarding (docs/design.md §2.4): first name, last initial, gender, 18+ confirmation,
 * city, at least three interests and language. The client validates with this schema for
 * instant feedback; the server action validates again before writing.
 */
export const onboardingSchema = z.object({
  firstName: firstNameSchema,
  lastInitial: lastInitialSchema,
  gender: genderSchema,
  isAdult: adultConfirmationSchema,
  cityId: cityIdSchema,
  interestIds: interestIdsSchema,
  locale: profileLocaleSchema,
});

export type OnboardingInput = z.input<typeof onboardingSchema>;
export type Onboarding = z.output<typeof onboardingSchema>;
export type OnboardingField = keyof OnboardingInput;

/**
 * First error code per top-level field, e.g. { firstName: "first_name_required" }.
 * Works for any object schema whose messages are codes.
 */
export function firstErrorByField<K extends string>(error: z.ZodError): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "") as K;
    if (key && out[key] === undefined) out[key] = issue.message;
  }
  return out;
}

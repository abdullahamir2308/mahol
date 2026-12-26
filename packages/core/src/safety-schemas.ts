import { z } from "zod";
import { uuidSchema } from "./ids";
import {
  PHOTO_VISIBILITY,
  REPORT_DETAILS_MAX,
  REPORT_REASON_CODES,
  REPORT_TARGETS,
  TURNSTILE_TOKEN_MAX,
  VERIFICATION_OBJECT_PATTERN,
  type VerificationKind,
} from "./safety";

/**
 * Zod schemas for the safety server actions and routes. Apart from the pure rules in `./safety`, so the browser
 * bundles of /verify, /settings/safety and the report dialog (which need the constants, not zod) stay about
 * 30 KB gzipped smaller: a module with top-level zod calls is kept whole once any of its exports is used.
 */

export const privacySettingsSchema = z.object({
  hideFromMen: z.boolean({ error: "invalid_input" }),
  photoVisibility: z.enum(PHOTO_VISIBILITY, { error: "invalid_input" }),
});
export type PrivacySettingsInput = z.infer<typeof privacySettingsSchema>;

export const reportInputSchema = z
  .object({
    targetType: z.enum(REPORT_TARGETS, { error: "invalid_input" }),
    targetId: uuidSchema,
    reason: z.enum(REPORT_REASON_CODES, { error: "invalid_reason" }),
    details: z
      .string()
      .trim()
      .max(REPORT_DETAILS_MAX, { error: "details_too_long" })
      .nullish()
      .transform((value) => value || null),
    /** Also block the reported person (user targets only). */
    alsoBlock: z.boolean().optional().default(false),
  })
  .refine((input) => !input.alsoBlock || input.targetType === "user", {
    error: "invalid_input",
    path: ["alsoBlock"],
  });
export type ReportInput = z.input<typeof reportInputSchema>;

export const blockInputSchema = z.object({ userId: uuidSchema });

export const familyLinkInputSchema = z.object({ planId: uuidSchema });
export const revokeFamilyLinkSchema = z.object({ linkId: uuidSchema });

function pathFor(kind: VerificationKind) {
  return z
    .string()
    .regex(VERIFICATION_OBJECT_PATTERN, { error: "invalid_path" })
    .refine((path) => path.endsWith(`-${kind}.jpg`) || path.endsWith(`-${kind}.webp`), {
      error: "invalid_path",
    });
}

export const verificationSubmitSchema = z.object({
  cnicFront: pathFor("front"),
  cnicBack: pathFor("back"),
  selfie: pathFor("selfie"),
});
export type VerificationSubmitInput = z.infer<typeof verificationSubmitSchema>;

/** Body of POST /auth/otp. The phone is checked against the enabled countries on the server. */
export const otpRequestBodySchema = z.object({
  phone: z.string({ error: "invalid_phone" }).trim().min(8).max(20),
  turnstileToken: z
    .string({ error: "captcha_failed" })
    .min(1, { error: "captcha_failed" })
    .max(TURNSTILE_TOKEN_MAX, { error: "captcha_failed" }),
  locale: z.enum(["en", "ur"]).optional(),
});
export type OtpRequestBody = z.infer<typeof otpRequestBodySchema>;

/**
 * The same body when the server has accepted the staging smoke bypass (apps/web/lib/auth-smoke.ts):
 * the Turnstile token may be absent, because automated smoke runs can't solve the widget.
 */
export const otpSmokeRequestBodySchema = otpRequestBodySchema.extend({
  turnstileToken: z.string().max(TURNSTILE_TOKEN_MAX).optional(),
});

/** An e-mail address as typed; the parsed value is trimmed and in lower case, as Supabase Auth stores it. */
export const signInEmailSchema = z
  .string({ error: "invalid_email" })
  .trim()
  .toLowerCase()
  .max(254, { error: "invalid_email" })
  .pipe(z.email({ error: "invalid_email" }));

/** POST /auth/email-code. */
export const emailCodeRequestBodySchema = otpRequestBodySchema
  .omit({ phone: true })
  .extend({ email: signInEmailSchema });
export type EmailCodeRequestBody = z.infer<typeof emailCodeRequestBodySchema>;

// --- Data rights (S18, W2.8) --------------------------------------------------------------------

/** "Delete account" body: the word the person typed to confirm (shown to them in their language). */
export const deleteAccountInputSchema = z
  .object({
    confirmation: z.string({ error: "invalid_input" }).max(64, { error: "invalid_input" }),
  })
  .strict();
export type DeleteAccountInput = z.infer<typeof deleteAccountInputSchema>;

import { z } from "zod";
import { uuidSchema } from "./ids";

/**
 * Safety, privacy and verification rules (W2.5, docs/design.md S14-S16, §2.5 flows 4-6). Pure: the
 * database is the real gate (RLS, definer RPCs, rate limits); these schemas validate input at the
 * server boundary and give the browser the same answers early. Error messages are stable codes.
 */

// --- Privacy (S14) ---------------------------------------------------------------------------

/** `public.photo_visibility`: who may see a profile photo. */
export const PHOTO_VISIBILITY = ["everyone", "members", "women", "nobody"] as const;
export type PhotoVisibility = (typeof PHOTO_VISIBILITY)[number];

export const privacySettingsSchema = z.object({
  hideFromMen: z.boolean({ error: "invalid_input" }),
  photoVisibility: z.enum(PHOTO_VISIBILITY, { error: "invalid_input" }),
});
export type PrivacySettingsInput = z.infer<typeof privacySettingsSchema>;

/**
 * "Hide my profile from men" only means something for women (hide_from_men hides a profile from
 * every viewer who isn't female). Men and people without a gender can't turn it on.
 */
export function canHideFromMen(gender: string | null | undefined): boolean {
  return gender === "female";
}

// --- Report and block (§2.5 flow 6) ----------------------------------------------------------

/** `public.report_target`. */
export const REPORT_TARGETS = ["user", "plan", "message"] as const;
export type ReportTargetType = (typeof REPORT_TARGETS)[number];

/** Reasons a person can pick (`keyword_filter` is the system's own and is never offered). */
export const REPORT_REASON_CODES = [
  "harassment",
  "spam",
  "inappropriate",
  "dating_or_solicitation",
  "safety",
  "fake_profile",
  "other",
] as const;
export type ReportReasonCode = (typeof REPORT_REASON_CODES)[number];

/** Reasons that fit each target, in display order (a plan can't be a fake profile). */
export const REPORT_REASONS_BY_TARGET: Record<ReportTargetType, readonly ReportReasonCode[]> = {
  user: [
    "harassment",
    "dating_or_solicitation",
    "fake_profile",
    "safety",
    "inappropriate",
    "spam",
    "other",
  ],
  plan: ["safety", "inappropriate", "dating_or_solicitation", "spam", "other"],
  message: ["harassment", "dating_or_solicitation", "inappropriate", "safety", "spam", "other"],
};

export const REPORT_DETAILS_MAX = 1000;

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

/**
 * An open report for the same target is returned again instead of a new one. A row created more
 * than `graceMs` before the answer arrived therefore means "you already reported this".
 */
export function isExistingReport(createdAt: string, now: number, graceMs = 15_000): boolean {
  const created = Date.parse(createdAt);
  return Number.isFinite(created) && now - created > graceMs;
}

// --- Family share (S15) ----------------------------------------------------------------------

/** 32 random bytes, base64url, no padding (DECISIONS 2026-12-19). */
export const FAMILY_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const familyLinkInputSchema = z.object({ planId: uuidSchema });
export const revokeFamilyLinkSchema = z.object({ linkId: uuidSchema });

export function isFamilyToken(value: string): boolean {
  return FAMILY_TOKEN_PATTERN.test(value);
}

/** Path of the public family page for a token. */
export function familySharePath(token: string): string {
  return `/share/${token}`;
}

// --- Host verification (S16) -----------------------------------------------------------------

export const VERIFICATION_KINDS = ["front", "back", "selfie"] as const;
export type VerificationKind = (typeof VERIFICATION_KINDS)[number];

/** Long edge after client-side compression. Enough to read a CNIC, small on a 3G upload. */
export const VERIFICATION_MAX_EDGE = 1600;
/** Aim for this size per photo; quality steps down until it fits (the bucket allows 5 MB). */
export const VERIFICATION_TARGET_BYTES = 1_200_000;
export const VERIFICATION_BUCKET_MAX_BYTES = 5 * 1024 * 1024;
/** Inputs larger than this are refused before decoding (a phone photo is 2-12 MB). */
export const VERIFICATION_INPUT_MAX_BYTES = 25 * 1024 * 1024;
export const VERIFICATION_JPEG_QUALITIES = [0.86, 0.78, 0.7, 0.6, 0.5] as const;

const UUID_PART = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** Mirrors `private.is_verification_object_name` (storage RLS). */
export const VERIFICATION_OBJECT_PATTERN = new RegExp(
  `^${UUID_PART}/[A-Za-z0-9_-]{8,64}-(front|back|selfie)\\.(jpg|webp)$`,
);

/** `<user_id>/<random>-<kind>.jpg`, the only names the bucket's insert policy accepts. */
export function verificationObjectName(
  userId: string,
  kind: VerificationKind,
  random: string,
): string {
  const name = `${userId}/${random}-${kind}.jpg`;
  if (!VERIFICATION_OBJECT_PATTERN.test(name)) throw new Error("invalid verification object name");
  return name;
}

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

/** True when every path sits in the user's own folder (the RPC checks this too). */
export function verificationPathsOwnedBy(input: VerificationSubmitInput, userId: string): boolean {
  const prefix = `${userId}/`;
  return [input.cnicFront, input.cnicBack, input.selfie].every((path) => path.startsWith(prefix));
}

/**
 * Size that fits `maxEdge` on the long side, keeping the aspect ratio. Never upscales. Integer
 * pixels, at least 1x1. Used by the canvas compressor (unit-tested without a browser).
 */
export function fitWithin(
  width: number,
  height: number,
  maxEdge: number = VERIFICATION_MAX_EDGE,
): { width: number; height: number } {
  if (!(width > 0) || !(height > 0) || !(maxEdge > 0)) throw new Error("invalid dimensions");
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** `public.verification_status` plus "none" (never submitted). */
export type VerificationState =
  | { state: "none" }
  | { state: "pending"; submittedAt: string }
  | { state: "approved" }
  | { state: "rejected"; reason: string | null; decidedAt: string | null };

/**
 * What S16 shows: a verified host is "approved" whatever the history says; otherwise the latest
 * submission decides (a newer pending row replaces an older rejection).
 */
export function verificationState(
  isVerifiedHost: boolean,
  latest: {
    status: "pending" | "approved" | "rejected";
    created_at: string;
    reviewed_at: string | null;
    reject_reason: string | null;
  } | null,
): VerificationState {
  if (isVerifiedHost) return { state: "approved" };
  if (!latest) return { state: "none" };
  if (latest.status === "pending") return { state: "pending", submittedAt: latest.created_at };
  if (latest.status === "rejected") {
    return { state: "rejected", reason: latest.reject_reason, decidedAt: latest.reviewed_at };
  }
  // Approved in the queue but the flag was later removed (admin): treat as not verified.
  return { state: "none" };
}

// --- OTP abuse limits (§3.5, DECISIONS 2026-12-20) -------------------------------------------

/** Cloudflare caps Turnstile response tokens at 2048 characters. */
export const TURNSTILE_TOKEN_MAX = 2048;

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

export interface RateLimitRule {
  /** Key prefix and the name admins use in `app_settings.rate_limits` to override `limit`. */
  name: string;
  limit: number;
  windowSeconds: number;
}

/**
 * Limits on SMS code requests, checked on the server before Supabase Auth is called. Supabase Auth
 * adds its own (one code per phone per 60 s, a project-wide SMS cap). Per IP is generous because
 * Pakistani mobile carriers put many people behind one address (CGNAT).
 */
export const OTP_RATE_LIMITS = {
  phoneHour: { name: "otp_phone", limit: 5, windowSeconds: 3600 },
  phoneDay: { name: "otp_phone_day", limit: 10, windowSeconds: 86_400 },
  ipHour: { name: "otp_ip", limit: 30, windowSeconds: 3600 },
} as const satisfies Record<string, RateLimitRule>;

// --- Data rights (S18, W2.8) --------------------------------------------------------------------

/** "Delete account" body: the word the person typed to confirm (shown to them in their language). */
export const deleteAccountInputSchema = z
  .object({
    confirmation: z.string({ error: "invalid_input" }).max(64, { error: "invalid_input" }),
  })
  .strict();
export type DeleteAccountInput = z.infer<typeof deleteAccountInputSchema>;

const normaliseWord = (value: string) => value.normalize("NFKC").trim().toLocaleLowerCase("en");

/** True when `typed` is one of the confirmation words (any locale), ignoring case and outer spaces. */
export function matchesDeleteConfirmation(typed: string, words: readonly string[]): boolean {
  const value = normaliseWord(typed);
  return value.length > 0 && words.some((word) => normaliseWord(word) === value);
}

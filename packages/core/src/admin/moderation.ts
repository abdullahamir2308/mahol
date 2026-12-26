import { z } from "zod";
import { uuidSchema } from "../ids";
import { REPORT_TARGETS, type ReportTargetType } from "../safety";
import { ASSIGNABLE_ROLES } from "./roles";

/**
 * Input shapes for the moderation actions. The admin console validates every submission with these
 * before it calls the database, and the database checks again (`moderate_report`, `set_user_status`,
 * `set_user_role`, `decide_host_verification` raise their own errors).
 */

export const REPORT_ACTIONS = ["dismiss", "warn", "hide_content", "suspend", "ban"] as const;
export type ReportAction = (typeof REPORT_ACTIONS)[number];

/** The kinds of thing a report can be about: the same list as `public.report_target` (safety.ts). */
export const REPORT_TARGET_TYPES = REPORT_TARGETS;

export const REPORT_STATUS_FILTERS = ["open", "actioned", "dismissed"] as const;
export type ReportStatusFilter = (typeof REPORT_STATUS_FILTERS)[number];

export const REPORT_NOTE_MAX = 1000;
export const REASON_MAX = 500;

/** Trimmed, empty -> null, too long -> invalid. */
function optionalNote(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value ? value : null));
}

/** Actions that make sense for a target: hiding needs a plan or a message; the rest work on the person behind it. */
export function actionsForTarget(targetType: ReportTargetType): ReportAction[] {
  return REPORT_ACTIONS.filter((action) => action !== "hide_content" || targetType !== "user");
}

export const LINKED_BAN_MAX = 50;
const linkedIdsSchema = z.array(uuidSchema).min(1).max(LINKED_BAN_MAX);
/** With a ban: the person it hits, and the other accounts on the same mailbox to ban too. */
const linkedBanSchema = z.object({ userId: uuidSchema, linkedIds: linkedIdsSchema }).strict();

export const moderateReportInputSchema = z
  .object({
    reportId: uuidSchema,
    action: z.enum(REPORT_ACTIONS),
    note: optionalNote(REPORT_NOTE_MAX),
    linked: linkedBanSchema.optional(),
  })
  .strict()
  .refine((value) => !value.linked || value.action === "ban", { path: ["linked"] });
export type ModerateReportInput = z.output<typeof moderateReportInputSchema>;

export const verificationDecisionInputSchema = z
  .object({
    verificationId: uuidSchema,
    approve: z.boolean(),
    reason: optionalNote(REASON_MAX),
  })
  .strict()
  .refine((value) => value.approve || value.reason !== null, {
    path: ["reason"],
    error: "reason_required",
  });
export type VerificationDecisionInput = z.output<typeof verificationDecisionInputSchema>;

export const ACCOUNT_STATUSES = ["active", "suspended", "banned"] as const;
export type AccountStatusName = (typeof ACCOUNT_STATUSES)[number];

export const userStatusInputSchema = z
  .object({
    userId: uuidSchema,
    status: z.enum(ACCOUNT_STATUSES),
    reason: optionalNote(REPORT_NOTE_MAX),
    /** Only with a ban: other accounts on the same mailbox to ban too. */
    linkedIds: linkedIdsSchema.optional(),
  })
  .strict()
  .refine((value) => !value.linkedIds || value.status === "banned", { path: ["linkedIds"] });
/** Whose linked accounts to show. */
export const linkedAccountsInputSchema = z.object({ userId: uuidSchema }).strict();
export type UserStatusInput = z.output<typeof userStatusInputSchema>;

export const userRoleInputSchema = z
  .object({ userId: uuidSchema, role: z.enum(ASSIGNABLE_ROLES) })
  .strict();
export type UserRoleInput = z.output<typeof userRoleInputSchema>;

/** The people an e-mail search found, as ids: the address itself never goes into a web address or a log. */
const idListSchema = z
  .string()
  .max(1000)
  .transform((value) => value.split(","))
  .pipe(z.array(uuidSchema).min(1).max(20));

/** Query-string filters of the users search page. Unknown or empty values are dropped, never an error. */
export const userSearchSchema = z.object({
  q: z
    .string()
    .trim()
    .max(60)
    .optional()
    .catch(undefined)
    .transform((v) => (v ? v : undefined)),
  ids: idListSchema.optional().catch(undefined),
  role: z.enum(["user", "ambassador", "moderator", "admin"]).optional().catch(undefined),
  status: z.enum(ACCOUNT_STATUSES).optional().catch(undefined),
});
export type UserSearch = z.output<typeof userSearchSchema>;

export const PLAN_STATUS_FILTERS = [
  "draft",
  "published",
  "full",
  "cancelled",
  "completed",
] as const;

export const planSearchSchema = z.object({
  q: z
    .string()
    .trim()
    .max(80)
    .optional()
    .catch(undefined)
    .transform((v) => (v ? v : undefined)),
  status: z.enum(PLAN_STATUS_FILTERS).optional().catch(undefined),
  city: uuidSchema.optional().catch(undefined),
});
export type PlanSearch = z.output<typeof planSearchSchema>;

/** Toggle a city or category on or off. */
export const liveToggleInputSchema = z
  .object({ kind: z.enum(["city", "category"]), id: uuidSchema, isLive: z.boolean() })
  .strict();
export type LiveToggleInput = z.output<typeof liveToggleInputSchema>;

// ---------------------------------------------------------------------------------------------
// Phase 2.5 (G4): kept evidence, number blocks and the linked-ban switch
// ---------------------------------------------------------------------------------------------

/** Opening one report's kept copy. One report at a time: every copy shown is an audit row. */
export const evidenceViewInputSchema = z.object({ reportId: uuidSchema }).strict();
export type EvidenceViewInput = z.output<typeof evidenceViewInputSchema>;

/** `app_settings.ban_linked_accounts` (admin only). */
export const banLinkedInputSchema = z.object({ enabled: z.boolean() }).strict();
export type BanLinkedInput = z.output<typeof banLinkedInputSchema>;

export const LIFT_BLOCK_REASON_MAX = 1000;

/**
 * True when the text holds 8 or more digits in a row once spaces, "+" and dashes are ignored (a phone
 * number, or a date like 2026-12-26). Western, Arabic-Indic and Urdu digits count. The database
 * refuses such a reason too (`admin_lift_phone_block`): the audit log must never hold a number.
 */
export function hasPhoneLikeDigits(text: string): boolean {
  return /[0-9\u0660-\u0669\u06F0-\u06F9]{8}/.test(
    text.replace(/[\s+\u2010\u2011\u2012\u2013\u2014\u2212-]/g, ""),
  );
}

/** A number with its country code; spaces, dashes and brackets are allowed ("+92 300 1234567"). */
const blockedPhoneSchema = z
  .string({ error: "invalid_phone" })
  .trim()
  .transform((value) => value.replace(/[\s()-]/g, ""))
  .pipe(z.string().regex(/^\+?[1-9][0-9]{7,14}$/, { error: "invalid_phone" }));

/** "Lift number block" (admins only): the typed number, and why. Neither is ever logged. */
export const liftPhoneBlockInputSchema = z
  .object({
    phone: blockedPhoneSchema,
    reason: optionalNote(LIFT_BLOCK_REASON_MAX).refine(
      (value) => value === null || !hasPhoneLikeDigits(value),
      { error: "reason_has_number" },
    ),
  })
  .strict();
export type LiftPhoneBlockInput = z.output<typeof liftPhoneBlockInputSchema>;

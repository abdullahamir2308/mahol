"use server";

import { getActor } from "@/app/(shell)/plans/_lib/actor";
import { logger, withActionContext } from "@/lib/log";
import { blockInputSchema, isExistingReport, reportInputSchema } from "@mahol/core";
import { blockUser, reportContent, unblockUser } from "@mahol/db";
import { getTranslations } from "next-intl/server";
import { revalidatePath } from "next/cache";
import {
  BLOCK_ERROR_KEYS,
  dbErrorCode,
  errorKey,
  REPORT_ERROR_KEYS,
  UNBLOCK_ERROR_KEYS,
  zodCode,
} from "./errors";

/**
 * Report and block (docs/design.md §2.5 flow 6), shared by the plan page, profiles and (W2.3) chat.
 * Everything runs as the signed-in user: report_content / block_user / unblock_user check what the
 * caller may see, and the database enforces the 10 reports per day limit (`rate_limited`).
 */

export type SafetyFailure = { status: "error"; code: string; message: string };
export type ReportResult =
  { status: "ok"; existing: boolean; blocked: boolean; blockFailed: boolean } | SafetyFailure;
export type BlockResult = { status: "ok" } | SafetyFailure;

async function failure(
  namespace: "safety.report.errors" | "safety.block.errors" | "safety.blocked.errors",
  key: string,
  code: string,
): Promise<SafetyFailure> {
  const t = await getTranslations(namespace);
  return { status: "error", code, message: t(key as "generic") };
}

export const reportContentAction = withActionContext(
  "reportContent",
  async (input: unknown): Promise<ReportResult> => {
    const parsed = reportInputSchema.safeParse(input);
    if (!parsed.success) {
      const code = zodCode(parsed.error.issues, ["invalid_reason", "details_too_long"]);
      return failure("safety.report.errors", errorKey(REPORT_ERROR_KEYS, code), code);
    }
    const actor = await getActor();
    if (!actor.ok) return failure("safety.report.errors", "not_authenticated", actor.code);
    const { targetType, targetId, reason, details, alsoBlock } = parsed.data;

    let existing: boolean;
    try {
      const row = await reportContent(
        actor.client,
        { type: targetType, id: targetId },
        reason,
        details,
      );
      existing = isExistingReport(row.created_at, Date.now());
    } catch (error) {
      const code = dbErrorCode(error);
      if (code === "generic") throw error;
      if (code === "rate_limited") logger.info("safety.report.rate_limited", {});
      return failure("safety.report.errors", errorKey(REPORT_ERROR_KEYS, code), code);
    }

    let blocked = false;
    let blockFailed = false;
    if (alsoBlock && targetType === "user") {
      try {
        await blockUser(actor.client, targetId);
        blocked = true;
      } catch (error) {
        // The report went through; say so, and let the person block from the profile instead.
        logger.warn("safety.report.block_failed", { code: dbErrorCode(error) });
        blockFailed = true;
      }
    }
    return { status: "ok", existing, blocked, blockFailed };
  },
);

export const blockUserAction = withActionContext(
  "blockUser",
  async (input: unknown): Promise<BlockResult> => {
    const parsed = blockInputSchema.safeParse(input);
    if (!parsed.success) return failure("safety.block.errors", "generic", "invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("safety.block.errors", "not_authenticated", actor.code);
    if (parsed.data.userId === actor.user.id) {
      return failure("safety.block.errors", "generic", "invalid_input");
    }
    try {
      await blockUser(actor.client, parsed.data.userId);
    } catch (error) {
      const code = dbErrorCode(error);
      if (code === "generic") throw error;
      return failure("safety.block.errors", errorKey(BLOCK_ERROR_KEYS, code), code);
    }
    // No revalidatePath here: it would re-render the current page at once, and the blocked person's
    // profile or plan vanishes under the open confirmation. Every page is dynamic; the dialog moves
    // the person on with router.replace + refresh when they close it.
    return { status: "ok" };
  },
);

export const unblockUserAction = withActionContext(
  "unblockUser",
  async (input: unknown): Promise<BlockResult> => {
    const parsed = blockInputSchema.safeParse(input);
    if (!parsed.success) return failure("safety.blocked.errors", "generic", "invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("safety.blocked.errors", "not_authenticated", actor.code);
    try {
      await unblockUser(actor.client, parsed.data.userId);
    } catch (error) {
      const code = dbErrorCode(error);
      if (code === "generic") throw error;
      return failure("safety.blocked.errors", errorKey(UNBLOCK_ERROR_KEYS, code), code);
    }
    revalidatePath("/settings/safety");
    return { status: "ok" };
  },
);

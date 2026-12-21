"use server";

import { getAdminActor } from "@/lib/admin/access";
import { SIGNED_URL_TTL_SECONDS } from "@/lib/admin/constants";
import { adminErrorKey } from "@/lib/admin/errors";
import { viewVerification } from "@/lib/admin/rpc";
import { SigningUnavailableError, signVerificationFiles } from "@/lib/admin/verification-files";
import { logger, withActionContext } from "@/lib/log";
import { uuidSchema, verificationDecisionInputSchema } from "@mahol/core";
import { decideHostVerification } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { refused, type AdminActionResult } from "../_lib/result";

/** Approve or reject a host verification (a rejection needs a reason). Audited by the database function. */
export const decideVerificationAction = withActionContext(
  "admin.decideVerification",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = verificationDecisionInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("verifications");
    if (!actor.ok) return refused(actor.code);
    try {
      await decideHostVerification(
        actor.ctx.client,
        parsed.data.verificationId,
        parsed.data.approve,
        parsed.data.reason,
      );
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
    revalidatePath("/admin", "layout");
    return { ok: true };
  },
);

const viewSchema = z.object({ verificationId: uuidSchema }).strict();

export interface VerificationDocuments {
  front: string | null;
  back: string | null;
  selfie: string | null;
  /** Seconds the links stay valid. */
  expiresInSeconds: number;
}

/**
 * Opens the documents of ONE pending request. `admin_view_verification` writes the audit row
 * (`verification.view`: who looked at whose documents) and answers with the storage paths; only after
 * that are signed URLs made, server-side with the service role (moderators have no storage read on
 * the bucket, W2.8 M2), five minutes at most, never stored or cached. Nothing is signed for the
 * list page, so just opening the queue touches no ID document.
 */
export const viewVerificationAction = withActionContext(
  "admin.viewVerification",
  async (input: unknown): Promise<AdminActionResult<{ documents: VerificationDocuments }>> => {
    const parsed = viewSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("verifications");
    if (!actor.ok) return refused(actor.code);
    const { client } = actor.ctx;
    let paths: Awaited<ReturnType<typeof viewVerification>>;
    try {
      // The moderator's own session: role check, pending + files present, audit row. Only then sign.
      paths = await viewVerification(client, parsed.data.verificationId);
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
    try {
      const urls = await signVerificationFiles([paths.front, paths.back, paths.selfie]);
      return {
        ok: true,
        documents: {
          front: urls[0] ?? null,
          back: urls[1] ?? null,
          selfie: urls[2] ?? null,
          expiresInSeconds: SIGNED_URL_TTL_SECONDS,
        },
      };
    } catch (error) {
      // Signing failed after the audited view (no key configured, storage down): log, show a retry.
      logger.error("admin.verification.sign_failed", {
        reason: error instanceof SigningUnavailableError ? "no_service_role_key" : "storage_error",
      });
      return { ok: false, code: "unknown" };
    }
  },
);

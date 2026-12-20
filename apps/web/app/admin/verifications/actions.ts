"use server";

import { adminErrorKey } from "@/lib/admin/errors";
import { getAdminActor } from "@/lib/admin/access";
import { withActionContext } from "@/lib/log";
import { verificationDecisionInputSchema } from "@mahol/core";
import { decideHostVerification } from "@mahol/db";
import { revalidatePath } from "next/cache";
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

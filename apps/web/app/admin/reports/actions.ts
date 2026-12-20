"use server";

import { adminErrorKey } from "@/lib/admin/errors";
import { getAdminActor } from "@/lib/admin/access";
import { withActionContext } from "@/lib/log";
import { moderateReportInputSchema } from "@mahol/core";
import { moderateReport } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { refused, type AdminActionResult } from "../_lib/result";

/**
 * Warn, hide content, suspend, ban or dismiss one report. The database function `moderate_report` does the
 * work (and writes the audit row) in one transaction; this only validates the input and checks the role.
 */
export const moderateReportAction = withActionContext(
  "admin.moderateReport",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = moderateReportInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("reports");
    if (!actor.ok) return refused(actor.code);
    try {
      await moderateReport(
        actor.ctx.client,
        parsed.data.reportId,
        parsed.data.action,
        parsed.data.note,
      );
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
    revalidatePath("/admin", "layout");
    return { ok: true };
  },
);

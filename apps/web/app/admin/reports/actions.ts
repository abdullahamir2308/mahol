"use server";

import { adminErrorKey } from "@/lib/admin/errors";
import { toEvidenceView, type EvidenceView } from "@/lib/admin/evidence";
import { getAdminActor } from "@/lib/admin/access";
import { withActionContext } from "@/lib/log";
import { evidenceViewInputSchema, moderateReportInputSchema } from "@mahol/core";
import { adminViewEvidence, moderateReport } from "@mahol/db";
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

/**
 * Opens the kept copy of what one report is about (the original is gone: the person deleted their
 * account, the plan or the message). One report at a time, only when a moderator asks: the database
 * writes an `evidence.view` audit row for every copy it returns, so this is never called for a whole
 * list. `evidence: null` means there is no copy (or it was already deleted).
 */
export const viewEvidenceAction = withActionContext(
  "admin.viewEvidence",
  async (input: unknown): Promise<AdminActionResult<{ evidence: EvidenceView | null }>> => {
    const parsed = evidenceViewInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("reports");
    if (!actor.ok) return refused(actor.code);
    try {
      const rows = await adminViewEvidence(actor.ctx.client, [parsed.data.reportId]);
      const row = rows.find((r) => r.report_id === parsed.data.reportId);
      return { ok: true, evidence: row ? toEvidenceView(row) : null };
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
  },
);

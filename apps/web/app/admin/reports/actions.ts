"use server";

import { adminErrorKey } from "@/lib/admin/errors";
import { toEvidenceView, type EvidenceView } from "@/lib/admin/evidence";
import { getAdminActor } from "@/lib/admin/access";
import { libraryPhoto, libraryVariantPath, uploadVariantUrl } from "@/lib/covers/resolve";
import { withActionContext } from "@/lib/log";
import { supabasePublicEnv } from "@/lib/supabase/env";
import { evidenceViewInputSchema, moderateReportInputSchema } from "@mahol/core";
import {
  adminBanWithLinked,
  adminViewEvidence,
  moderateReport,
  type ModerationEvidence,
} from "@mahol/db";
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
      const { reportId, action, note, linked } = parsed.data;
      // A ban with other accounts on the same mailbox: the report and every ban in one transaction.
      if (linked) await adminBanWithLinked(actor.ctx.client, { ...linked, reason: note, reportId });
      else await moderateReport(actor.ctx.client, reportId, action, note);
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
    revalidatePath("/admin", "layout");
    return { ok: true };
  },
);

/** The photo a reported plan had. Its files are kept while the copy is (migration 20261226150200). */
function coverUrl(row: ModerationEvidence): string | null {
  if (row.plan_cover_path)
    return uploadVariantUrl(supabasePublicEnv().url, row.plan_cover_path, 800);
  const photo = libraryPhoto(row.plan_cover_preset);
  return photo ? libraryVariantPath(photo.slug, photo.n, 800) : null;
}

/**
 * Opens the kept copy of what one report is about: a plan or profile as it was when it was reported, or
 * something that is gone since (the person deleted their account, the plan or the message). One report at a time, only when a moderator asks: the database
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
      return { ok: true, evidence: row ? toEvidenceView(row, coverUrl(row)) : null };
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
  },
);

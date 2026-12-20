import { requireAdminSection } from "@/lib/admin/access";
import { nowMs } from "@/lib/admin/format";
import { weekendWindow } from "@mahol/core";
import { getTranslations } from "next-intl/server";
import { BulkUpload } from "./_components/bulk-upload";

/**
 * A create call handles at most 25 rows (the browser sends a bigger file in chunks), so none runs long;
 * the limit below is the backstop for a slow database.
 */
export const maxDuration = 60;

/** Upload many plans at once from a spreadsheet saved as CSV. */
export default async function BulkPage() {
  await requireAdminSection("ambassador");
  const t = await getTranslations("admin.ambassador.bulk");
  // The template's example row starts on the coming Saturday at 10:00 (Pakistan time).
  const exampleStart = `${weekendWindow(nowMs()).saturday} 10:00`;
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-title">{t("title")}</h1>
        <p className="text-body text-muted">{t("intro")}</p>
      </div>
      <BulkUpload exampleStart={exampleStart} />
    </div>
  );
}

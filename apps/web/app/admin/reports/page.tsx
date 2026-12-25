import { requireAdminSection } from "@/lib/admin/access";
import { nowMs } from "@/lib/admin/format";
import { loadBanLinkedAccounts, loadReports } from "@/lib/admin/queries";
import { REPORT_STATUS_FILTERS, type ReportStatusFilter } from "@mahol/core";
import { buttonClassName, EmptyState } from "@mahol/ui";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { z } from "zod";
import { FilterLinks } from "../_components/filter-links";
import { ReportCard } from "./_components/report-card";

const searchSchema = z.object({
  status: z.enum(REPORT_STATUS_FILTERS).catch("open"),
  before: z.iso.datetime({ offset: true }).optional().catch(undefined),
});

/** The reports queue: open reports oldest first (closest to the 24-hour target), handled ones newest first. */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireAdminSection("reports");
  const raw = await searchParams;
  const { status, before } = searchSchema.parse({
    status: typeof raw.status === "string" ? raw.status : undefined,
    before: typeof raw.before === "string" ? raw.before : undefined,
  });
  const [t, { items, hasMore }, linkedBan] = await Promise.all([
    getTranslations("admin.reports"),
    loadReports(ctx.client, status, before),
    // Only admins can read the setting; a moderator's preview says "unless an admin switched it off".
    ctx.role === "admin" ? loadBanLinkedAccounts(ctx.client) : Promise.resolve(null),
  ]);
  const now = nowMs();
  const last = items.at(-1);

  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-title">{t("title")}</h1>
      <FilterLinks
        label={t("tabs.label")}
        items={REPORT_STATUS_FILTERS.map((value: ReportStatusFilter) => ({
          key: value,
          href: value === "open" ? "/admin/reports" : `/admin/reports?status=${value}`,
          label: t(`tabs.${value}`),
          active: value === status,
        }))}
      />
      {items.length === 0 ? (
        <EmptyState title={t(`empty.${status}`)} headingLevel={2} />
      ) : (
        <ul className="flex flex-col gap-3" data-testid="report-list">
          {items.map((report) => (
            <li key={report.id}>
              <ReportCard report={report} now={now} linkedBan={linkedBan} />
            </li>
          ))}
        </ul>
      )}
      {hasMore && last ? (
        <Link
          href={`/admin/reports?status=${status}&before=${encodeURIComponent(last.createdAt)}`}
          className={buttonClassName({ variant: "secondary", className: "self-start" })}
        >
          {(await getTranslations("admin.common"))("showOlder")}
        </Link>
      ) : null}
    </div>
  );
}

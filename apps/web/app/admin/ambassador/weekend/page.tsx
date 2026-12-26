import { requireAdminSection } from "@/lib/admin/access";
import { nowMs } from "@/lib/admin/format";
import { loadCategories, loadCities } from "@/lib/admin/queries";
import { weekendPlanCounts } from "@/lib/admin/rpc";
import {
  buildChecklist,
  WEEKEND_TARGET_MAX,
  WEEKEND_TARGET_MIN,
  weekendWindow,
  type WeekendCellStatus,
} from "@mahol/core";
import { Badge, buttonClassName, EmptyState } from "@mahol/ui";
import { CircleAlert, CircleCheck, CirclePlus, TrendingUp } from "lucide-react";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { Card } from "../../_components/card";

const ICONS: Record<WeekendCellStatus, ReactNode> = {
  empty: <CircleAlert className="size-4" />,
  needs_plans: <CirclePlus className="size-4" />,
  on_target: <CircleCheck className="size-4" />,
  over_target: <TrendingUp className="size-4" />,
};

/**
 * Seed-weekend checklist: for every focus city and category, how many plans (of any audience) start on the
 * coming Saturday or Sunday, against the target of 15 to 20.
 */
export default async function WeekendPage() {
  const ctx = await requireAdminSection("ambassador");
  const locale = await getLocale();
  const weekend = weekendWindow(nowMs());
  const [t, format, cities, categories, counts] = await Promise.all([
    getTranslations("admin.ambassador.weekend"),
    getFormatter(),
    loadCities(ctx.client),
    loadCategories(ctx.client),
    weekendPlanCounts(ctx.client, weekend.from, weekend.to),
  ]);
  const label = (row: { nameEn: string; nameUr: string }) =>
    locale === "ur" ? row.nameUr : row.nameEn;
  const focusCities = cities
    .filter((c) => c.isLive && c.isFocus)
    .map((c) => ({ id: c.id, slug: c.slug, label: label(c) }));
  const liveCategories = categories
    .filter((c) => c.isLive)
    .map((c) => ({ id: c.id, slug: c.slug, label: label(c) }));
  const checklist = buildChecklist(focusCities, liveCategories, counts);
  const categoryLabel = new Map(liveCategories.map((c) => [c.id, c.label]));
  const day = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
    return format.dateTime(new Date(Date.UTC(y, m - 1, d)), {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="text-title">{t("title")}</h1>
        <p className="text-body text-muted">
          {t("intro", { min: WEEKEND_TARGET_MIN, max: WEEKEND_TARGET_MAX })}
        </p>
        <p className="text-meta text-muted" data-testid="weekend-window">
          {t("window", { saturday: day(weekend.saturday), sunday: day(weekend.sunday) })}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link href="/admin/ambassador" className={buttonClassName({ variant: "primary" })}>
          {t("add")}
        </Link>
      </div>

      {checklist.length === 0 ? (
        <EmptyState title={t("emptyCities")} headingLevel={2} />
      ) : (
        <ul className="flex flex-col gap-4" data-testid="weekend-checklist">
          {checklist.map((row) => (
            <li key={row.city.id}>
              <Card data-testid="weekend-city" data-city={row.city.slug}>
                <div className="flex flex-col gap-0.5">
                  <h2 className="text-heading">{row.city.label}</h2>
                  <p className="text-meta text-muted">
                    {t("cityTotal", {
                      count: row.total,
                      onTarget: row.cellsOnTarget,
                      categories: row.cells.length,
                    })}
                  </p>
                </div>
                <ul className="divide-y divide-line">
                  {row.cells.map((cell) => (
                    <li
                      key={cell.categoryId}
                      className="flex flex-col gap-1.5 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-x-4"
                      data-testid="weekend-cell"
                      data-category={liveCategories.find((c) => c.id === cell.categoryId)?.slug}
                      data-count={cell.count}
                      data-status={cell.status}
                    >
                      <div className="flex min-w-0 flex-col">
                        <span className="text-body font-medium break-words">
                          {categoryLabel.get(cell.categoryId)}
                        </span>
                        <span className="text-meta text-muted">
                          {t("count", { count: cell.count })}
                          {" · "}
                          {t("target", { min: WEEKEND_TARGET_MIN, max: WEEKEND_TARGET_MAX })}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:flex-col sm:items-end sm:gap-1 sm:text-end">
                        <Badge
                          tone={cell.status === "on_target" ? "outline" : "accent"}
                          icon={ICONS[cell.status]}
                        >
                          {t(`statusLabel.${cell.status}`)}
                        </Badge>
                        {cell.status === "empty" || cell.status === "needs_plans" ? (
                          <span className="text-caption text-muted">
                            {t(`status.${cell.status}`, { count: cell.toSeed })}
                          </span>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

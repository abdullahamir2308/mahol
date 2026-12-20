import { requireAdminSection } from "@/lib/admin/access";
import { countPendingVerifications, loadSlaSummary } from "@/lib/admin/queries";
import { canAccessSection } from "@mahol/core";
import { buttonClassName } from "@mahol/ui";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Card } from "./_components/card";
import { ageText } from "./_lib/age";

/** The moderation overview: how many reports wait, how old the oldest is, and how fast they are handled. */
export default async function AdminOverviewPage() {
  const ctx = await requireAdminSection("overview");
  // Ambassadors have no moderation data: their home is the ambassador tools.
  if (ctx.role === "ambassador") redirect("/admin/ambassador");

  const [t, tc, format, sla, pending] = await Promise.all([
    getTranslations("admin.overview"),
    getTranslations("admin.common"),
    getFormatter(),
    loadSlaSummary(ctx.client),
    canAccessSection(ctx.role, "verifications")
      ? countPendingVerifications(ctx.client)
      : Promise.resolve(null),
  ]);
  const oldest = sla.oldestOpenAgeMs === null ? null : ageText(sla.oldestOpenAgeMs);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title">{t("title")}</h1>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card data-testid="sla-open">
          <dt className="text-meta text-muted">{t("openReports")}</dt>
          <dd className="text-title">{format.number(sla.openCount)}</dd>
        </Card>
        <Card data-testid="sla-oldest">
          <dt className="text-meta text-muted">{t("oldestOpen")}</dt>
          <dd className="text-heading">
            {oldest ? tc(oldest.key, oldest.values) : t("noneOpen")}
          </dd>
        </Card>
        <Card data-testid="sla-over">
          <dt className="text-meta text-muted">{t("overSla")}</dt>
          <dd className="text-title">{format.number(sla.openOverSla)}</dd>
        </Card>
        {pending !== null ? (
          <Card data-testid="sla-verifications">
            <dt className="text-meta text-muted">{t("pendingVerifications")}</dt>
            <dd className="text-title">{format.number(pending)}</dd>
          </Card>
        ) : null}
      </dl>

      {sla.openOverSla > 0 ? (
        <p role="status" className="text-body font-medium text-accent-text">
          {t("slaWarning", { count: sla.openOverSla })}
        </p>
      ) : null}

      <section aria-labelledby="sla-heading" className="flex flex-col gap-3">
        <h2 id="sla-heading" className="text-heading">
          {t("slaTitle")}
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {sla.windows.map((window) => (
            <li key={window.days}>
              <Card data-testid={`sla-window-${window.days}`}>
                <h3 className="text-meta text-muted">{t("slaWindow", { days: window.days })}</h3>
                {window.percentWithinSla === null ? (
                  <p className="text-body">{t("slaNone")}</p>
                ) : (
                  <>
                    <p className="text-title" data-testid={`sla-percent-${window.days}`}>
                      {format.number(window.percentWithinSla / 100, { style: "percent" })}
                    </p>
                    <p className="text-meta text-muted">
                      {t("slaDetail", {
                        within: window.withinSla,
                        due: window.withinSla + window.outsideSla,
                      })}
                    </p>
                  </>
                )}
              </Card>
            </li>
          ))}
        </ul>
        <p className="text-meta text-muted">{t("slaNote")}</p>
      </section>

      <div className="flex flex-wrap gap-3">
        {canAccessSection(ctx.role, "reports") ? (
          <Link href="/admin/reports" className={buttonClassName({ variant: "primary" })}>
            {t("goReports")}
          </Link>
        ) : null}
        {pending !== null ? (
          <Link href="/admin/verifications" className={buttonClassName({ variant: "secondary" })}>
            {t("goVerifications")}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

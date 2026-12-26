import { withBdiName } from "@/app/p/[id]/_lib/person-name";
import { requireAdminSection } from "@/lib/admin/access";
import { personName } from "@/lib/admin/format";
import { loadCities } from "@/lib/admin/queries";
import { searchPlans } from "@/lib/admin/rpc";
import { PLAN_STATUS_FILTERS, planSearchSchema } from "@mahol/core";
import { Badge, EmptyState } from "@mahol/ui";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { Card } from "../_components/card";
import { SearchForm } from "../_components/search-form";

/** Plans search across every audience, so a report about any plan can be looked into. */
export default async function PlansPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireAdminSection("plans");
  const raw = await searchParams;
  const search = planSearchSchema.parse({
    q: typeof raw.q === "string" ? raw.q : undefined,
    status: typeof raw.status === "string" && raw.status !== "" ? raw.status : undefined,
    city: typeof raw.city === "string" && raw.city !== "" ? raw.city : undefined,
  });
  const locale = await getLocale();
  const [t, ta, tc, tu, format, cities, rows] = await Promise.all([
    getTranslations("admin.plans"),
    getTranslations("admin"),
    getTranslations("admin.common"),
    getTranslations("ui.audience"),
    getFormatter(),
    loadCities(ctx.client),
    searchPlans(ctx.client, {
      limit: 50,
      ...(search.q ? { query: search.q } : {}),
      ...(search.status ? { status: search.status } : {}),
      ...(search.city ? { cityId: search.city } : {}),
    }),
  ]);
  const cityName = new Map(cities.map((c) => [c.id, locale === "ur" ? c.nameUr : c.nameEn]));

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="text-title">{t("title")}</h1>
        <p className="text-body text-muted">{t("hint")}</p>
      </div>
      <SearchForm
        action="/admin/plans"
        submitLabel={tc("search")}
        resetLabel={tc("reset")}
        fields={[
          {
            kind: "text",
            name: "q",
            label: t("searchLabel"),
            value: search.q ?? "",
            maxLength: 80,
          },
          {
            kind: "select",
            name: "status",
            label: t("statusLabel"),
            value: search.status ?? "",
            placeholder: t("anyStatus"),
            options: PLAN_STATUS_FILTERS.map((value) => ({
              value,
              label: ta(`planStatus.${value}`),
            })),
          },
          {
            kind: "select",
            name: "city",
            label: t("cityLabel"),
            value: search.city ?? "",
            placeholder: t("anyCity"),
            options: cities.map((c) => ({ value: c.id, label: cityName.get(c.id) ?? c.slug })),
          },
        ]}
      />
      <p className="text-meta text-muted" role="status">
        {t("results", { count: rows.length })}
      </p>
      {rows.length === 0 ? (
        <EmptyState title={t("empty")} headingLevel={2} />
      ) : (
        <ul className="flex flex-col gap-3" data-testid="plan-list">
          {rows.map((row) => (
            <li key={row.id}>
              <Card data-testid="plan-row" data-plan-id={row.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-card-title">{row.title}</p>
                  <Badge tone="neutral">{ta(`planStatus.${row.status}`)}</Badge>
                  <Badge tone="outline">
                    {tu(row.audience === "mixed" ? "open" : row.audience)}
                  </Badge>
                </div>
                <p className="text-meta text-muted">
                  {withBdiName(
                    (host) => t("hostedBy", { host }),
                    personName({
                      first_name: row.host_first_name,
                      last_initial: row.host_last_initial,
                    }) ?? tc("unknownPerson"),
                  )}
                  {cityName.get(row.city_id) ? ` · ${cityName.get(row.city_id)}` : null}
                </p>
                <p className="text-meta text-muted">
                  {t("starts", {
                    when: format.dateTime(new Date(row.starts_at), {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }),
                  })}
                  {" · "}
                  {t("spots", { taken: row.spots_taken, capacity: row.capacity })}
                </p>
                <p className="text-caption text-muted" dir="ltr">
                  {row.id}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

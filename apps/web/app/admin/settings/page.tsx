import { requireAdminSection } from "@/lib/admin/access";
import { loadCategories, loadCities, loadRateLimitOverrides } from "@/lib/admin/queries";
import { rateLimitFormValues } from "@mahol/core";
import { getLocale, getTranslations } from "next-intl/server";
import { Card } from "../_components/card";
import { LiveToggle } from "./_components/live-toggle";
import { RateLimitsForm } from "./_components/rate-limits-form";

/** Admin-only switches: which cities and categories are live, and the rate-limit overrides. */
export default async function SettingsPage() {
  const ctx = await requireAdminSection("settings");
  const locale = await getLocale();
  const [t, cities, categories, overrides] = await Promise.all([
    getTranslations("admin.settings"),
    loadCities(ctx.client),
    loadCategories(ctx.client),
    loadRateLimitOverrides(ctx.client),
  ]);
  const nameOf = (row: { nameEn: string; nameUr: string }) =>
    locale === "ur" ? row.nameUr : row.nameEn;

  return (
    <div className="flex flex-col gap-8">
      <h1 className="text-title">{t("title")}</h1>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="cities-heading" className="flex flex-col gap-3">
          <div>
            <h2 id="cities-heading" className="text-heading">
              {t("cities")}
            </h2>
            <p className="text-meta text-muted">{t("citiesHint")}</p>
          </div>
          <Card className="divide-y divide-line gap-0 py-1" data-testid="cities-card">
            {cities.map((city) => (
              <LiveToggle
                key={city.id}
                kind="city"
                id={city.id}
                name={nameOf(city)}
                initial={city.isLive}
              />
            ))}
          </Card>
        </section>

        <section aria-labelledby="categories-heading" className="flex flex-col gap-3">
          <div>
            <h2 id="categories-heading" className="text-heading">
              {t("categories")}
            </h2>
            <p className="text-meta text-muted">{t("categoriesHint")}</p>
          </div>
          <Card className="divide-y divide-line gap-0 py-1" data-testid="categories-card">
            {categories.map((category) => (
              <LiveToggle
                key={category.id}
                kind="category"
                id={category.id}
                name={nameOf(category)}
                initial={category.isLive}
              />
            ))}
          </Card>
        </section>
      </div>

      <section aria-labelledby="limits-heading" className="flex flex-col gap-3">
        <h2 id="limits-heading" className="text-heading">
          {t("rateLimits.title")}
        </h2>
        <RateLimitsForm initial={rateLimitFormValues(overrides)} />
      </section>
    </div>
  );
}

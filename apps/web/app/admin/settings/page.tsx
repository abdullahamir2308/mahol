import { requireAdminSection } from "@/lib/admin/access";
import {
  loadBanLinkedAccounts,
  loadCategories,
  loadCities,
  loadRateLimitOverrides,
} from "@/lib/admin/queries";
import { rateLimitFormValues } from "@mahol/core";
import { getLocale, getTranslations } from "next-intl/server";
import { Card } from "../_components/card";
import { LiftBlockForm } from "./_components/lift-block-form";
import { LinkedBanToggle } from "./_components/linked-ban-toggle";
import { LiveToggle } from "./_components/live-toggle";
import { RateLimitsForm } from "./_components/rate-limits-form";

/** Admin-only switches: which cities and categories are live, and the rate-limit overrides. */
export default async function SettingsPage() {
  const ctx = await requireAdminSection("settings");
  const locale = await getLocale();
  const [t, tBrand, cities, categories, overrides, banLinked] = await Promise.all([
    getTranslations("admin.settings"),
    getTranslations("brand"),
    loadCities(ctx.client),
    loadCategories(ctx.client),
    loadRateLimitOverrides(ctx.client),
    loadBanLinkedAccounts(ctx.client),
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

      <section aria-labelledby="linked-ban-heading" className="flex flex-col gap-3">
        <div>
          <h2 id="linked-ban-heading" className="text-heading">
            {t("linkedBan.title")}
          </h2>
          <p className="text-meta text-muted">{t("linkedBan.description")}</p>
        </div>
        <Card className="gap-0 py-1" data-testid="linked-ban-card">
          {/* Admins can always read the row; true is the working default if it is somehow missing. */}
          <LinkedBanToggle initial={banLinked ?? true} />
        </Card>
      </section>

      <section aria-labelledby="phone-block-heading" className="flex flex-col gap-3">
        <h2 id="phone-block-heading" className="text-heading">
          {t("phoneBlock.title")}
        </h2>
        <Card data-testid="phone-block-card">
          <LiftBlockForm brand={tBrand("name")} />
        </Card>
      </section>

      <section aria-labelledby="limits-heading" className="flex flex-col gap-3">
        <h2 id="limits-heading" className="text-heading">
          {t("rateLimits.title")}
        </h2>
        <RateLimitsForm initial={rateLimitFormValues(overrides)} />
      </section>
    </div>
  );
}

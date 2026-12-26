import { requireAdminSection } from "@/lib/admin/access";
import {
  loadAccountSettings,
  loadBanLinkedAccounts,
  loadCategories,
  loadCities,
  loadRateLimitOverrides,
} from "@/lib/admin/queries";
import { rateLimitFormValues } from "@mahol/core";
import { adminListCityRequests } from "@mahol/db";
import { getLocale, getTranslations } from "next-intl/server";
import { Card } from "../_components/card";
import { CityList } from "./_components/city-list";
import { CityRequests } from "./_components/city-requests";
import { LiftBlockForm } from "./_components/lift-block-form";
import { LiveToggle } from "./_components/live-toggle";
import { RateLimitsForm } from "./_components/rate-limits-form";
import { SettingToggle } from "./_components/setting-toggle";
import { SignupLimitsForm } from "./_components/signup-limits-form";

/** Admin-only switches: cities (open, focus, asked for) and categories, who may host, new accounts, blocks and rate limits. */
export default async function SettingsPage() {
  const ctx = await requireAdminSection("settings");
  const locale = await getLocale();
  const [t, tBrand, cities, categories, overrides, banLinked, accounts, requests] =
    await Promise.all([
      getTranslations("admin.settings"),
      getTranslations("brand"),
      loadCities(ctx.client),
      loadCategories(ctx.client),
      loadRateLimitOverrides(ctx.client),
      loadBanLinkedAccounts(ctx.client),
      loadAccountSettings(ctx.client),
      adminListCityRequests(ctx.client),
    ]);
  const nameOf = (row: { nameEn: string; nameUr: string }) =>
    locale === "ur" ? row.nameUr : row.nameEn;

  const cityNames = new Map(cities.map((c) => [c.id, nameOf(c)]));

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
          <CityList cities={cities} />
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

      <section aria-labelledby="city-requests-heading" className="flex flex-col gap-3">
        <div>
          <h2 id="city-requests-heading" className="text-heading">
            {t("cityRequests.title")}
          </h2>
          <p className="text-meta text-muted">{t("cityRequests.description")}</p>
        </div>
        <CityRequests
          requests={requests.map((r) => ({
            name: r.name,
            name_key: r.name_key,
            people: r.people,
            near: cityNames.get(r.nearest_city_id ?? "") ?? null,
          }))}
        />
      </section>

      <section aria-labelledby="host-check-heading" className="flex flex-col gap-3">
        <div>
          <h2 id="host-check-heading" className="text-heading">
            {t("hostCheck.title")}
          </h2>
          <p className="text-meta text-muted">{t("hostCheck.description")}</p>
        </div>
        <Card className="gap-0 py-1" data-testid="host-check-card">
          <SettingToggle setting="hostCheck" initial={accounts.hostsNeedCheckedId} />
        </Card>
      </section>

      <section aria-labelledby="signup-limits-heading" className="flex flex-col gap-3">
        <h2 id="signup-limits-heading" className="text-heading">
          {t("signupLimits.title")}
        </h2>
        <SignupLimitsForm initial={accounts.signupLimits} />
      </section>

      <section aria-labelledby="linked-ban-heading" className="flex flex-col gap-3">
        <div>
          <h2 id="linked-ban-heading" className="text-heading">
            {t("linkedBan.title")}
          </h2>
          <p className="text-meta text-muted">{t("linkedBan.description")}</p>
        </div>
        <Card className="gap-0 py-1" data-testid="linked-ban-card">
          {/* Admins can always read the row; true is the working default if it is somehow missing. */}
          <SettingToggle setting="linkedBan" initial={banLinked ?? true} />
        </Card>
      </section>

      <section aria-labelledby="phone-block-heading" className="flex flex-col gap-3">
        <h2 id="phone-block-heading" className="text-heading">
          {t("phoneBlock.title")}
        </h2>
        <Card data-testid="phone-block-card">
          <LiftBlockForm kind="phone" brand={tBrand("name")} />
        </Card>
      </section>

      <section aria-labelledby="email-block-heading" className="flex flex-col gap-3">
        <h2 id="email-block-heading" className="text-heading">
          {t("emailBlock.title")}
        </h2>
        <Card data-testid="email-block-card">
          <LiftBlockForm kind="email" brand={tBrand("name")} />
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

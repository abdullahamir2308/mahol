import { loadCategoryOptions } from "@/app/(shell)/create/_lib/load";
import { requireAdminSection } from "@/lib/admin/access";
import { loadCities } from "@/lib/admin/queries";
import { nowMs } from "@/lib/admin/format";
import type { Locale } from "@mahol/i18n";
import { getLocale, getTranslations } from "next-intl/server";
import { CreatePlanForm } from "./_components/create-plan-form";

/** Create and publish a plan on behalf of a verified host, in a focus city (other cities: bulk upload). */
export default async function AmbassadorCreatePage() {
  const ctx = await requireAdminSection("ambassador");
  const locale = (await getLocale()) as Locale;
  const [t, categories, cities] = await Promise.all([
    getTranslations("admin.ambassador.create"),
    loadCategoryOptions(ctx.client, locale),
    loadCities(ctx.client),
  ]);
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-title">{t("title")}</h1>
        <p className="text-body text-muted">{t("intro")}</p>
      </div>
      <CreatePlanForm
        cities={cities
          .filter((c) => c.isLive && c.isFocus)
          .map((c) => ({ value: c.id, label: locale === "ur" ? c.nameUr : c.nameEn }))}
        categories={categories}
        nowIso={new Date(nowMs()).toISOString()}
      />
    </div>
  );
}

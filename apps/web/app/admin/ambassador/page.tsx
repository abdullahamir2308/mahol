import { loadPlanFormOptions } from "@/app/(shell)/create/_lib/load";
import { requireAdminSection } from "@/lib/admin/access";
import { nowMs } from "@/lib/admin/format";
import type { Locale } from "@mahol/i18n";
import { getLocale, getTranslations } from "next-intl/server";
import { CreatePlanForm } from "./_components/create-plan-form";

/** Create and publish a plan on behalf of a verified host. */
export default async function AmbassadorCreatePage() {
  const ctx = await requireAdminSection("ambassador");
  const locale = (await getLocale()) as Locale;
  const [t, options] = await Promise.all([
    getTranslations("admin.ambassador.create"),
    loadPlanFormOptions(ctx.client, locale),
  ]);
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-title">{t("title")}</h1>
        <p className="text-body text-muted">{t("intro")}</p>
      </div>
      <CreatePlanForm
        cities={options.cities}
        categories={options.categories}
        nowIso={new Date(nowMs()).toISOString()}
      />
    </div>
  );
}

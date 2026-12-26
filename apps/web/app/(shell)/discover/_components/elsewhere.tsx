import { logger } from "@/lib/log";
import type { MaholClient } from "@mahol/db";
import { PlanCard } from "@mahol/ui";
import { getLocale, getTranslations } from "next-intl/server";
import { loadElsewhere, type RefItem } from "../_lib/data";
import { discoverCardProps } from "./plan-items";

/**
 * Below an empty or closed city: the soonest plans in other cities, each with its city name. The database picks
 * and orders them (`list_plans_elsewhere`) with the viewer's own rights. An extra: if it fails, it isn't there.
 */
export async function Elsewhere({
  client,
  cityId,
  categories,
}: {
  client: MaholClient;
  cityId: string;
  categories: readonly RefItem[];
}) {
  const [t, locale] = await Promise.all([getTranslations("discover.elsewhere"), getLocale()]);
  let found;
  try {
    found = await loadElsewhere(client, cityId);
  } catch (error) {
    logger.error("discover: loading plans elsewhere failed", { error });
    return null;
  }
  if (found.plans.length === 0) return null;
  const context = { hosts: found.hosts, city: null, categories };

  return (
    <section aria-labelledby="elsewhere" className="flex flex-col gap-4" data-testid="elsewhere">
      <div className="flex flex-col gap-0.5">
        <h2 id="elsewhere" className="text-heading">
          {t("title")}
        </h2>
        <p className="text-meta text-muted">{t("description")}</p>
      </div>
      <ul className="grid grid-cols-1 gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 lg:gap-x-6">
        {found.plans.map((plan) => (
          <li key={plan.id} data-plan-card="">
            <PlanCard
              {...discoverCardProps(plan, context, {
                cityName: locale === "ur" ? plan.city_name_ur : plan.city_name_en,
              })}
              headingLevel={3}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

import { loadCategories, loadCities } from "@/app/(shell)/discover/_lib/data";
import type { MaholClient } from "@mahol/db";
import type { Locale } from "@mahol/i18n";
import type { SelectOption } from "@mahol/ui";
import type { CategoryOption } from "../_components/plan-form";

export interface PlanFormOptions {
  cities: SelectOption[];
  categories: CategoryOption[];
}

/** Live cities and categories, named in the viewer's language (reference data, readable by everyone). */
export async function loadPlanFormOptions(
  client: MaholClient,
  locale: Locale,
): Promise<PlanFormOptions> {
  const [cities, categories] = await Promise.all([
    loadCities(client, locale),
    loadCategories(client, locale),
  ]);
  return {
    cities: cities.map((c) => ({ value: c.id, label: c.name })),
    categories: categories.map((c) => ({ id: c.id, slug: c.slug, name: c.name })),
  };
}

import { loadCategories, loadCity, type CityItem } from "@/app/(shell)/discover/_lib/data";
import type { MaholClient } from "@mahol/db";
import type { Locale } from "@mahol/i18n";
import type { CategoryOption } from "../_components/plan-form";

/** Live categories, named in the viewer's language (reference data, readable by everyone). */
export async function loadCategoryOptions(
  client: MaholClient,
  locale: Locale,
): Promise<CategoryOption[]> {
  const categories = await loadCategories(client, locale);
  return categories.map((c) => ({ id: c.id, slug: c.slug, name: c.name }));
}

/** The city a new plan starts with: the one asked for (`?city=`), else the host's own. Never a closed one. */
export async function loadStartCity(
  client: MaholClient,
  locale: Locale,
  slug: string | undefined,
  ownCityId: string | null,
): Promise<CityItem | null> {
  const asked = slug ? await loadCity(client, locale, { slug }) : null;
  if (asked?.isOpen) return asked;
  const own = ownCityId ? await loadCity(client, locale, { id: ownCityId }) : null;
  return own?.isOpen ? own : null;
}

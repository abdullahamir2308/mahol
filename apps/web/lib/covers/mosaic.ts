import type { PublicPlanFull } from "@mahol/db";
import { libraryPhoto, resolveCover } from "./resolve";

const MOSAIC_COUNT = 4;

/**
 * Curated library photos for the hero mosaic, in order of preference. Each subject survives the
 * tall 4:5 crop on mobile (no wide close-ups), and the four shown span different categories.
 * Photos already on the "Happening soon" cards below are skipped, so nothing repeats on screen.
 */
export const MOSAIC_CANDIDATES = [
  "travel-trips/6",
  "sports/3",
  "womens-circles/5",
  "bikes-cars/4",
  "gaming-esports/5",
  "tech-startups/3",
  "travel-trips/1",
  "sports/4",
  "bikes-cars/1",
  "womens-circles/1",
] as const;

/** The mosaic's library ids: candidates not used by a preview card, one per category first. */
export function pickMosaic(
  previews: readonly Pick<
    PublicPlanFull,
    "id" | "category_slug" | "cover_path" | "cover_preset" | "cover_color"
  >[],
): string[] {
  const used = new Set<string>();
  for (const plan of previews) {
    const cover = resolveCover({
      id: plan.id,
      categorySlug: plan.category_slug,
      coverPath: plan.cover_path,
      coverPreset: plan.cover_preset,
      coverColor: plan.cover_color,
    });
    if (cover.kind === "library") used.add(`${cover.slug}/${cover.n}`);
  }
  const free = MOSAIC_CANDIDATES.filter((id) => !used.has(id) && libraryPhoto(id));
  const picked: string[] = [];
  const categories = new Set<string>();
  for (const id of free) {
    const slug = id.split("/")[0]!;
    if (picked.length < MOSAIC_COUNT && !categories.has(slug)) {
      picked.push(id);
      categories.add(slug);
    }
  }
  for (const id of free) {
    if (picked.length >= MOSAIC_COUNT) break;
    if (!picked.includes(id)) picked.push(id);
  }
  return picked;
}

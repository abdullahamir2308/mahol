import {
  autoCoverIndex,
  COVER_BUCKET,
  coverObjectName,
  parseCoverPreset,
  type CoverVariantWidth,
} from "@mahol/core";
import { COVER_LIBRARY, type LibraryPhoto } from "./library";

/**
 * Which picture a plan shows (docs/design.md §2.7.4): the host's upload, the curated photo they
 * picked, a library photo chosen from the plan id when they picked none, or the brand fallback
 * (restricted plans, categories without a library, failed loads).
 */
export type ResolvedCover =
  | { kind: "upload"; base: string; color: string | null }
  | { kind: "library"; slug: string; n: number; color: string; alt: string; auto: boolean }
  | { kind: "none" };

export interface CoverFields {
  id: string;
  categorySlug: string | null | undefined;
  coverPath?: string | null;
  coverPreset?: string | null;
  coverColor?: string | null;
  /** Restricted plans never show a photo, even if a caller passes one. */
  restricted?: boolean;
}

export type LibrarySlug = keyof typeof COVER_LIBRARY;

export function isLibrarySlug(slug: string | null | undefined): slug is LibrarySlug {
  return !!slug && Object.prototype.hasOwnProperty.call(COVER_LIBRARY, slug);
}

/** The curated photos for a category (empty when it has none). */
export function libraryFor(slug: string | null | undefined): readonly LibraryPhoto[] {
  return isLibrarySlug(slug) ? COVER_LIBRARY[slug] : [];
}

/** A curated photo by preset id `<slug>/<n>`, or null when it isn't in the library. */
export function libraryPhoto(
  id: string | null | undefined,
): (LibraryPhoto & { slug: string }) | null {
  const parsed = parseCoverPreset(id);
  if (!parsed) return null;
  const photo = libraryFor(parsed.slug).find((p) => p.n === parsed.n);
  return photo ? { ...photo, slug: parsed.slug } : null;
}

/** The library photo a plan without a chosen cover shows (stable per plan id). */
export function autoLibraryPhoto(
  planId: string,
  categorySlug: string | null | undefined,
): (LibraryPhoto & { slug: string }) | null {
  const photos = libraryFor(categorySlug);
  const n = autoCoverIndex(planId, photos.length);
  const photo = photos.find((p) => p.n === n) ?? photos[0];
  return photo && categorySlug ? { ...photo, slug: categorySlug } : null;
}

export function resolveCover(plan: CoverFields): ResolvedCover {
  if (plan.restricted) return { kind: "none" };
  if (plan.coverPath) {
    return { kind: "upload", base: plan.coverPath, color: plan.coverColor ?? null };
  }
  const chosen = libraryPhoto(plan.coverPreset);
  if (chosen) return { kind: "library", ...chosen, auto: false };
  const auto = autoLibraryPhoto(plan.id, plan.categorySlug);
  if (auto) return { kind: "library", ...auto, auto: true };
  return { kind: "none" };
}

/** Public path of a library variant (served from apps/web/public). */
export function libraryVariantPath(
  slug: string,
  n: number,
  width: CoverVariantWidth | "og",
): string {
  return width === "og" ? `/covers/${slug}/${n}-og.jpg` : `/covers/${slug}/${n}-${width}.webp`;
}

/** Public object URL of an upload variant (the bucket is public; paths are unguessable). */
export function uploadVariantUrl(
  supabaseUrl: string,
  base: string,
  width: CoverVariantWidth,
): string {
  const root = supabaseUrl.replace(/\/+$/, "");
  const name = coverObjectName(base, width)
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `${root}/storage/v1/object/public/${COVER_BUCKET}/${name}`;
}

/** The placeholder colour shown while the photo loads. */
export function coverColor(cover: ResolvedCover): string | null {
  return cover.kind === "none" ? null : cover.color;
}

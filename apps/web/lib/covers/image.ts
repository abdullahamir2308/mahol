import type { CoverVariantWidth } from "@mahol/core";
import type { CoverSource } from "@mahol/ui";
import { getImageProps } from "next/image";
import {
  libraryVariantPath,
  resolveCover,
  uploadVariantUrl,
  type CoverFields,
  type ResolvedCover,
} from "./resolve";

/** Every cover is 4:3; width/height keep layout stable while it loads. */
const W = 1600;
const H = 1200;

/** Where a cover appears, so the browser downloads the right variant. */
export const COVER_SIZES = {
  /** Discover / landing feature card: one column on mobile, 2–3 columns on desktop. */
  card: "(min-width: 1024px) 360px, (min-width: 640px) 50vw, 100vw",
  /**
   * Plan page hero: full width on mobile, the main column on desktop. Phones above 2.5x density
   * are capped near 2x (the 800w variant, about 45 KB instead of 130 KB): the hero is the LCP on
   * slow 4G, and 2x is already sharp at that size.
   */
  hero: "(min-width: 1024px) 720px, (min-resolution: 2.5dppx) 72vw, 100vw",
  /** 64px thumbnail in compact rows. */
  thumb: "64px",
  /** Cover picker tiles. */
  tile: "(min-width: 640px) 160px, 33vw",
} as const;

function supabaseUrl(): string {
  return process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
}

/**
 * `src`/`srcSet` for a resolved cover. Library photos go through Next's image optimiser (static
 * files), except with `presized` (the plan hero), which uses their pre-sized variants; uploads are already pre-sized, so they are served straight from the public bucket with
 * a srcSet of their two variants (Supabase transformations need the Pro plan; §2.7.4).
 */
export function coverSource(
  cover: ResolvedCover,
  sizes: string,
  opts: { presized?: boolean } = {},
): CoverSource | null {
  if (cover.kind === "none") return null;
  if (cover.kind === "library" && opts.presized) {
    // The LCP hero: the library's own WebP variants, straight from the static files (immutable
    // cache), so the first view never waits for the optimiser to encode a size.
    const url = (w: CoverVariantWidth) => libraryVariantPath(cover.slug, cover.n, w);
    return { src: url(800), srcSet: `${url(800)} 800w, ${url(1600)} 1600w`, width: W, height: H };
  }
  if (cover.kind === "upload") {
    const url = (w: CoverVariantWidth) => uploadVariantUrl(supabaseUrl(), cover.base, w);
    return {
      src: url(800),
      srcSet: `${url(800)} 800w, ${url(1600)} 1600w`,
      width: W,
      height: H,
    };
  }
  const { props } = getImageProps({
    src: libraryVariantPath(cover.slug, cover.n, 1600),
    width: W,
    height: H,
    sizes,
    alt: "",
  });
  return { src: props.src, srcSet: props.srcSet, width: W, height: H };
}

/** Resolve and size in one step: what PlanCard / the plan hero need. */
export function planCover(
  plan: CoverFields,
  sizes: string,
  opts: { presized?: boolean } = {},
): { cover: CoverSource | null; color: string | null; resolved: ResolvedCover } {
  const resolved = resolveCover(plan);
  return {
    resolved,
    cover: coverSource(resolved, sizes, opts),
    color: resolved.kind === "none" ? null : resolved.color,
  };
}

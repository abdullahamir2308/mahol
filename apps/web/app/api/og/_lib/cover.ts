import { libraryVariantPath, resolveCover, uploadVariantUrl } from "@/lib/covers/resolve";
import { COVER_MAX_BYTES } from "@mahol/core";
import type { PublicPlan } from "@mahol/db";

/** The cover takes the start 55% of the 1200x630 card: 660x630, the library's `-og.jpg` size. */
export const OG_COVER = { width: 660, height: 630 } as const;
const TIMEOUT_MS = 2500;
/**
 * Uploads are host-controlled bytes. A real variant is at most 1600x1200; refuse anything bigger
 * before decoding (a 2 MB WebP can claim 16383x16383, about 1 GB decoded).
 */
export const OG_MAX_INPUT_PIXELS = 1600 * 1200;
const UPLOAD_FORMATS = new Set(["webp", "jpeg"]);

export type OgCoverSource =
  | { kind: "library"; path: string; color: string }
  | { kind: "upload"; url: string; color: string | null }
  | null;

/**
 * Where the preview's photo comes from. Library photos ship a JPEG variant (the OG renderer can't
 * read WebP); uploads are WebP or JPEG, so the route re-encodes them. Restricted plans get none.
 */
export function ogCoverSource(plan: PublicPlan | null, supabaseUrl: string): OgCoverSource {
  if (!plan || plan.restricted) return null;
  const cover = resolveCover({
    id: plan.id,
    categorySlug: plan.category_slug,
    coverPath: plan.cover_path,
    coverPreset: plan.cover_preset,
    coverColor: plan.cover_color,
  });
  if (cover.kind === "library") {
    return {
      kind: "library",
      path: libraryVariantPath(cover.slug, cover.n, "og"),
      color: cover.color,
    };
  }
  if (cover.kind === "upload" && supabaseUrl) {
    return {
      kind: "upload",
      url: uploadVariantUrl(supabaseUrl, cover.base, 800),
      color: cover.color,
    };
  }
  return null;
}

type Fetch = (input: URL | string, init?: RequestInit) => Promise<Response>;

/**
 * The cover as a JPEG data URL for the renderer, or null (no photo; slow, failed, oversized or
 * malformed fetch): the card then falls back to the plain brand layout with the category tint,
 * never a broken image. Uploads are decoded with a pixel limit and must be WebP or JPEG.
 */
export async function loadOgCover(
  source: OgCoverSource,
  origin: string,
  fetchImpl: Fetch = fetch,
): Promise<string | null> {
  if (!source) return null;
  try {
    const url = source.kind === "library" ? new URL(source.path, origin) : source.url;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > COVER_MAX_BYTES) {
      await res.body?.cancel();
      return null;
    }
    let bytes: Buffer = Buffer.from(await res.arrayBuffer());
    if (bytes.length > COVER_MAX_BYTES) return null;
    if (source.kind === "upload") {
      const sharp = (await import("sharp")).default;
      const image = sharp(bytes, { limitInputPixels: OG_MAX_INPUT_PIXELS, failOn: "error" });
      const { format } = await image.metadata();
      if (!format || !UPLOAD_FORMATS.has(format)) return null;
      bytes = await image
        .resize(OG_COVER.width, OG_COVER.height, { fit: "cover" })
        .jpeg({ quality: 80, mozjpeg: true })
        .toBuffer();
    }
    return `data:image/jpeg;base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

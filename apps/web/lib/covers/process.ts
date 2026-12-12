import {
  COVER_INPUT_MAX_BYTES,
  COVER_INPUT_TYPES,
  COVER_MAX_BYTES,
  COVER_VARIANT_WIDTHS,
  COVER_FORMAT_MIME,
  COVER_WEBP_QUALITY,
  coverCropRect,
  type CoverFormat,
  type CoverVariantWidth,
} from "@mahol/core";

/**
 * Browser-side cover processing (docs/design.md §2.7.4). The photo is decoded with
 * createImageBitmap (EXIF orientation applied), cropped to 4:3 around the host's focus point and
 * re-encoded to WebP (JPEG where the browser can't encode WebP) on a canvas. Re-encoding drops every metadata block, so EXIF (including GPS)
 * never leaves the phone. Nothing here runs on the server.
 */

export type CoverProcessError = "unsupported" | "tooLarge" | "failed";

export class CoverError extends Error {
  constructor(public readonly code: CoverProcessError) {
    super(code);
    this.name = "CoverError";
  }
}

export interface DecodedCover {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  /** Object URL of a downscaled preview for the crop frame; revoke with `releaseCover`. */
  previewUrl: string;
  /** Dominant colour (#RRGGBB), the placeholder while the photo loads. */
  color: string;
}

export type EncodedCover = Record<CoverVariantWidth, Blob> & { format: CoverFormat };

const HEIC_EXT = /\.(heic|heif)$/i;

/** True for the formats the picker accepts (HEIC by extension too: some phones send no type). */
export function isAcceptedCoverFile(file: Pick<File, "type" | "name" | "size">): boolean {
  return (
    (COVER_INPUT_TYPES as readonly string[]).includes(file.type) ||
    (file.type === "" && HEIC_EXT.test(file.name))
  );
}

function canvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

function context(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext("2d");
  if (!ctx) throw new CoverError("failed");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

function toBlob(c: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => c.toBlob(resolve, type, quality));
}

const hex = (n: number) => Math.round(n).toString(16).padStart(2, "0").toUpperCase();

/** Average colour of the whole photo (a 1×1 downscale). */
export function dominantColor(source: CanvasImageSource): string {
  const c = canvas(1, 1);
  const ctx = context(c);
  ctx.drawImage(source, 0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/** Decodes a picked file. Throws CoverError("unsupported" | "tooLarge"). */
export async function decodeCover(file: File): Promise<DecodedCover> {
  if (!isAcceptedCoverFile(file)) throw new CoverError("unsupported");
  if (file.size > COVER_INPUT_MAX_BYTES) throw new CoverError("tooLarge");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    // e.g. HEIC on a browser that can't decode it.
    throw new CoverError("unsupported");
  }
  const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
  const preview = canvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  context(preview).drawImage(bitmap, 0, 0, preview.width, preview.height);
  const blob =
    (await toBlob(preview, "image/webp", 0.8)) ?? (await toBlob(preview, "image/jpeg", 0.8));
  if (!blob) throw new CoverError("failed");
  return {
    bitmap,
    width: bitmap.width,
    height: bitmap.height,
    previewUrl: URL.createObjectURL(blob),
    color: dominantColor(preview),
  };
}

/**
 * Crops to 4:3 around `focus` and encodes both variants as WebP, lowering the quality step by step
 * if a variant would exceed the 2 MB bucket limit. WebKit (Safari, every iPhone browser) can't
 * encode WebP: toBlob then returns a PNG or null, so both variants are encoded as JPEG instead
 * (the bucket accepts image/webp and image/jpeg).
 */
export async function encodeCover(
  decoded: Pick<DecodedCover, "bitmap" | "width" | "height">,
  focus: { x: number; y: number },
): Promise<EncodedCover> {
  const { sx, sy, sw, sh } = coverCropRect(decoded.width, decoded.height, focus);
  const out = {} as EncodedCover;
  let format: CoverFormat = "webp";
  for (const width of COVER_VARIANT_WIDTHS) {
    const height = Math.round((width * 3) / 4);
    const c = canvas(width, height);
    context(c).drawImage(decoded.bitmap, sx, sy, sw, sh, 0, 0, width, height);
    let blob: Blob | null = null;
    for (let q = COVER_WEBP_QUALITY; q >= 0.4; q -= 0.1) {
      blob = await toBlob(c, COVER_FORMAT_MIME[format], q);
      if (format === "webp" && blob?.type !== COVER_FORMAT_MIME.webp) {
        // No WebP encoder: switch to JPEG for this and every later variant, same quality ladder.
        format = "jpeg";
        blob = await toBlob(c, COVER_FORMAT_MIME.jpeg, q);
      }
      if (!blob) throw new CoverError("failed");
      if (blob.type !== COVER_FORMAT_MIME[format]) throw new CoverError("unsupported");
      if (blob.size <= COVER_MAX_BYTES) break;
    }
    if (!blob || blob.size > COVER_MAX_BYTES) throw new CoverError("tooLarge");
    out[width] = blob;
  }
  // Both variants share one format (a JPEG 1600w next to a WebP 800w would break the names).
  if (out[800].type !== out[1600].type) throw new CoverError("failed");
  out.format = format;
  return out;
}

export function releaseCover(decoded: Pick<DecodedCover, "bitmap" | "previewUrl"> | null): void {
  if (!decoded) return;
  decoded.bitmap.close();
  URL.revokeObjectURL(decoded.previewUrl);
}

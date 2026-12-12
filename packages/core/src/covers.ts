import { z } from "zod";
import { uuidSchema } from "./ids";

/**
 * Plan cover rules (docs/design.md §2.7.4). Mirrors the checks in
 * supabase/migrations/*_plan_covers.sql so the web app refuses bad input before a round trip.
 *
 * - Upload: base path `<plan_id>/<random>` in the `plan-covers` bucket; the files are
 *   `<base>-800.webp` and `<base>-1600.webp`, re-encoded in the browser (EXIF stripped). Browsers
 *   that can't encode WebP (Safari on iPhone) upload JPEG instead: the base is then
 *   `<plan_id>/<random>.jpg` and the files `<random>-800.jpg` / `<random>-1600.jpg`.
 * - Preset: a curated library photo `<category-slug>/<n>`.
 * - Auto: neither; the app picks a library photo deterministically from the plan id.
 */

export const COVER_BUCKET = "plan-covers";
/** Bucket limit per object (2 MB), also enforced by the bucket itself. */
export const COVER_MAX_BYTES = 2 * 1024 * 1024;
/** Output widths; every cover is 4:3. */
export const COVER_VARIANT_WIDTHS = [800, 1600] as const;
export type CoverVariantWidth = (typeof COVER_VARIANT_WIDTHS)[number];
export const COVER_ASPECT = 4 / 3;
/** Quality the browser encodes uploads at (lowered step by step if a variant exceeds the limit). */
export const COVER_WEBP_QUALITY = 0.82;

/** Upload formats: WebP where the browser can encode it, JPEG otherwise (WebKit). */
export const COVER_FORMATS = ["webp", "jpeg"] as const;
export type CoverFormat = (typeof COVER_FORMATS)[number];
export const COVER_FORMAT_MIME: Record<CoverFormat, string> = {
  webp: "image/webp",
  jpeg: "image/jpeg",
};
const COVER_FORMAT_EXT: Record<CoverFormat, string> = { webp: ".webp", jpeg: ".jpg" };
/** Marks a JPEG upload in plans.cover_path (`<plan_id>/<random>.jpg`); WebP bases have none. */
const JPEG_BASE_SUFFIX = ".jpg";
/** Input formats the picker offers; HEIC works only where the browser can decode it. */
export const COVER_INPUT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;
/** Signed upload URLs per user per hour (each upload takes one; a host rarely needs more than a few). */
export const COVER_UPLOADS_PER_HOUR = 20;
/** Refuse absurd inputs before decoding (a phone photo is 2–12 MB). */
export const COVER_INPUT_MAX_BYTES = 25 * 1024 * 1024;

export const COVER_PRESET_RE = /^[a-z0-9]+(-[a-z0-9]+)*\/[1-9][0-9]?$/;
export const COVER_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
/** The random part of an upload base path. */
export const COVER_KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;

export const coverPresetSchema = z.string().regex(COVER_PRESET_RE);
export const coverColorSchema = z.string().regex(COVER_COLOR_RE);
export const coverKeySchema = z.string().regex(COVER_KEY_RE);
export const coverFormatSchema = z.enum(COVER_FORMATS);

/** What the host chose, as the browser sends it to the server action. */
export const coverChoiceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("auto") }),
  z.object({ kind: z.literal("preset"), id: coverPresetSchema }),
  z.object({
    kind: z.literal("upload"),
    key: coverKeySchema,
    color: coverColorSchema,
    format: coverFormatSchema.default("webp"),
  }),
]);
export type CoverChoice = z.input<typeof coverChoiceSchema>;

export const createCoverUploadSchema = z.object({
  planId: z
    .string()
    .transform((v) => v.toLowerCase())
    .pipe(uuidSchema),
  format: coverFormatSchema.default("webp"),
});

export const setPlanCoverSchema = z.object({
  planId: z
    .string()
    .transform((v) => v.toLowerCase())
    .pipe(uuidSchema),
  cover: coverChoiceSchema,
});
export type SetPlanCoverInput = z.infer<typeof setPlanCoverSchema>;

/** `<plan_id>/<key>` (WebP) or `<plan_id>/<key>.jpg` (JPEG): the value stored in plans.cover_path. */
export function coverBasePath(planId: string, key: string, format: CoverFormat = "webp"): string {
  return `${planId}/${key}${format === "jpeg" ? JPEG_BASE_SUFFIX : ""}`;
}

/** The upload format a stored base path names. */
export function coverFormatOf(base: string): CoverFormat {
  return base.endsWith(JPEG_BASE_SUFFIX) ? "jpeg" : "webp";
}

/** Object name of one variant inside the bucket (`<stem>-800.webp`, or `.jpg` for JPEG bases). */
export function coverObjectName(base: string, width: CoverVariantWidth): string {
  const format = coverFormatOf(base);
  const stem = format === "jpeg" ? base.slice(0, -JPEG_BASE_SUFFIX.length) : base;
  return `${stem}-${width}${COVER_FORMAT_EXT[format]}`;
}

/** True when a stored cover_path belongs to this plan (the database checks the same). */
export function isCoverPathOf(planId: string, path: string | null | undefined): boolean {
  if (!path) return false;
  const [folder, name, ...rest] = path.split("/");
  const key = name?.endsWith(JPEG_BASE_SUFFIX) ? name.slice(0, -JPEG_BASE_SUFFIX.length) : name;
  return rest.length === 0 && folder === planId && COVER_KEY_RE.test(key ?? "");
}

/** Splits a preset id into its category slug and 1-based index, or null when malformed. */
export function parseCoverPreset(
  id: string | null | undefined,
): { slug: string; n: number } | null {
  if (!id || !COVER_PRESET_RE.test(id)) return null;
  const [slug, n] = id.split("/");
  return { slug: slug!, n: Number(n) };
}

/**
 * Deterministic library index (1..count) for a plan without a chosen cover: FNV-1a over the
 * plan id, so the same plan always shows the same photo on every screen and in the OG image.
 */
export function autoCoverIndex(planId: string, count: number): number {
  if (!Number.isInteger(count) || count < 1) return 0;
  let hash = 0x811c9dc5;
  for (let i = 0; i < planId.length; i++) {
    hash ^= planId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash % count) + 1;
}

/** A fresh random key for an upload (URL-safe, 22 chars from 16 random bytes). */
export function newCoverKey(random: (bytes: Uint8Array) => Uint8Array): string {
  const bytes = random(new Uint8Array(16));
  let out = "";
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  for (const b of bytes) out += alphabet[b & 63];
  return out.padEnd(22, "A").slice(0, 22);
}

/**
 * Crop rectangle for a 4:3 frame inside a source image, positioned by a focus point in percent
 * (physical, like CSS object-position: 0 = left/top, 100 = right/bottom).
 */
export function coverCropRect(
  sourceWidth: number,
  sourceHeight: number,
  focus: { x: number; y: number },
): { sx: number; sy: number; sw: number; sh: number } {
  const clamp = (v: number) => Math.min(100, Math.max(0, Number.isFinite(v) ? v : 50));
  let sw = sourceWidth;
  let sh = sourceWidth / COVER_ASPECT;
  if (sh > sourceHeight) {
    sh = sourceHeight;
    sw = sourceHeight * COVER_ASPECT;
  }
  const sx = ((sourceWidth - sw) * clamp(focus.x)) / 100;
  const sy = ((sourceHeight - sh) * clamp(focus.y)) / 100;
  return { sx: Math.round(sx), sy: Math.round(sy), sw: Math.round(sw), sh: Math.round(sh) };
}

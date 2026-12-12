/**
 * PWA icon builders. The brand icon (brand/app-icon.png) is a 440px raster on a presentation sheet, so we
 * re-render the same mark from its measured geometry (packages/ui/src/brand/geometry.ts) at any size,
 * and `compareWithBrand()` proves the render matches the source PNG. Ask Abdullah for the SVG sources
 * (design.md 2.2) and swap them in here when they exist.
 */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { MARK, MARK_POSITIONS, markPoint } from "../../../../packages/ui/src/brand/geometry.ts";
import { color, colorDark } from "../../../../packages/ui/tokens.ts";

export const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
export const BRAND_DIR = join(REPO_ROOT, "brand");
export const PUBLIC_DIR = fileURLToPath(new URL("../../public/", import.meta.url));

/** Position of the dark app icon inside brand/app-icon.png (1920x1200 sheet). */
export const BRAND_ICON_CROP = { left: 460, top: 168, width: 440, height: 440 };
/** Corner radius of the brand icon as a fraction of its width (measured against the source, see compareWithBrand). */
export const ICON_RADIUS = 0.25;

/**
 * Dark app icon as SVG.
 * - maskable: full-bleed square (the OS applies its own mask). The mark keeps the brand proportions
 *   (about 58% of the width), which sits inside the 80% maskable safe zone.
 * - otherwise: the rounded "squircle" icon with transparent corners.
 */
export function iconSvg(
  size: number,
  { maskable = false, radius = ICON_RADIUS }: { maskable?: boolean; radius?: number } = {},
): Buffer {
  const k = size / BRAND_ICON_CROP.width;
  const c = MARK.center;
  const shapes = MARK_POSITIONS.map(({ angle, ring }) => {
    const { x, y } = markPoint(angle);
    return ring
      ? `<circle cx="${x}" cy="${y}" r="${MARK.ringOuterRadius - MARK.ringStroke / 2}" fill="none" stroke="${color.accent}" stroke-width="${MARK.ringStroke}"/>`
      : `<circle cx="${x}" cy="${y}" r="${MARK.dotRadius}" fill="${colorDark.text}"/>`;
  }).join("");
  const rx = maskable ? 0 : size * radius;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
      `<rect width="${size}" height="${size}" rx="${rx}" fill="${colorDark.canvas}"/>` +
      `<g transform="translate(${size / 2} ${size / 2}) scale(${k}) translate(${-c} ${-c})">${shapes}</g>` +
      `</svg>`,
  );
}

export const png = (svg: Buffer, size: number): Promise<Buffer> =>
  sharp(svg, { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();

/**
 * Mean absolute per-channel difference (0-255) between our 440px render and the dark icon cropped from
 * brand/app-icon.png, both composited over the sheet's sand background. About 1-3 is anti-aliasing noise.
 */
export async function compareWithBrand({
  radius = ICON_RADIUS,
}: { radius?: number } = {}): Promise<number> {
  const size = BRAND_ICON_CROP.width;
  const bg = { r: 0xef, g: 0xe9, b: 0xdf }; // sand, the sheet background around the icon
  const ours = await sharp(iconSvg(size, { radius }), { density: 384 })
    .resize(size, size)
    .flatten({ background: bg })
    .removeAlpha()
    .raw()
    .toBuffer();
  const theirs = await sharp(join(BRAND_DIR, "app-icon.png"))
    .extract(BRAND_ICON_CROP)
    .removeAlpha()
    .raw()
    .toBuffer();
  let total = 0;
  for (let i = 0; i < ours.length; i++) total += Math.abs(ours[i]! - theirs[i]!);
  return total / ours.length;
}

/** Minimal ICO container holding PNG images (supported by every browser since IE9). */
export function ico(images: { size: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ size, data }) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

/**
 * Crops the real logo lockups out of the brand sheets, trims the background and re-adds clear space of
 * one dot-diameter (design.md 2.2). Output is 3x for display at 240px (en) / about 190px (ur).
 */
export async function lockups(): Promise<
  { file: string; width: number; height: number; buffer: Buffer }[]
> {
  const cream = { r: 0xfb, g: 0xf6, b: 0xee };
  const out: { file: string; width: number; height: number; buffer: Buffer }[] = [];
  const jobs: [
    string,
    string,
    { left: number; top: number; width: number; height: number },
    number,
  ][] = [
    // [output file, source sheet, extract region (generous, inside the cream area), output width px]
    ["lockup-en.png", "primary-logo.png", { left: 400, top: 360, width: 1240, height: 340 }, 720],
    ["lockup-ur.png", "lockups.png", { left: 1380, top: 940, width: 900, height: 420 }, 560],
  ];
  for (const [file, source, region, width] of jobs) {
    // Two steps: inside one sharp() chain `trim` would run before `extract`.
    const cropped = await sharp(join(BRAND_DIR, source)).extract(region).toBuffer();
    const trimmed = await sharp(cropped).trim({ background: cream, threshold: 12 }).toBuffer();
    const meta = await sharp(trimmed).metadata();
    const pad = Math.round(MARK.dotRadius * 2 * ((meta.width ?? 1130) / 1130)); // one dot-diameter at this crop's scale
    const buffer = await sharp(trimmed)
      .extend({ top: pad, bottom: pad, left: pad, right: pad, background: cream })
      .resize({ width })
      .png({ compressionLevel: 9 })
      .toBuffer();
    const { width: w = 0, height: h = 0 } = await sharp(buffer).metadata();
    out.push({ file, width: w, height: h, buffer });
  }
  return out;
}

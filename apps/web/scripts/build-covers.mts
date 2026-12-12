/**
 * Builds the curated cover library (design.md 2.7.4) from downloaded originals.
 *
 *   pnpm --filter @mahol/web covers <folder with the downloaded originals>
 *
 * The originals are untrusted downloads: keep them in their own empty folder outside the repo, named
 * `<category-slug>-<n>.jpg` as listed in scripts/covers.sources.json. For each photo this writes (committed, so builds
 * never need this step):
 *   public/covers/<slug>/<n>-1600.webp   1600x1200 (4:3), hero, budget 180 KB
 *   public/covers/<slug>/<n>-800.webp    800x600 (4:3), cards, budget 70 KB
 *   public/covers/<slug>/<n>-og.jpg      660x630, the photo half of the link preview (the OG renderer can't read WebP)
 * plus lib/covers/library.ts (typed manifest with the dominant colour) and public/covers/CREDITS.md.
 * Re-encoding strips every bit of EXIF/XMP metadata (sharp writes none unless asked).
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";
import sharp, { type Sharp } from "sharp";

interface Source {
  n: number;
  page: string;
  image: string;
  photographer: string;
  username: string | null;
  /** The source page's own title. */
  title: string;
  /** Our description of the photo (what it shows), used as alt text where a cover isn't decorative. */
  alt: string;
  /** sharp crop position when the subject isn't centred ("top", "bottom", "left", "right", ...). */
  position?: string;
}

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "..");
const publicDir = join(appDir, "public", "covers");
const manifestFile = join(appDir, "lib", "covers", "library.ts");
const sources = JSON.parse(readFileSync(join(here, "covers.sources.json"), "utf8")) as Record<
  string,
  Source[]
>;

const BUDGET = { card: 70 * 1024, hero: 180 * 1024, og: 90 * 1024 } as const;

const input = process.argv[2];
if (!input) {
  console.error("usage: node scripts/build-covers.mts <folder with <slug>-<n>.jpg originals>");
  process.exit(2);
}

/**
 * Highest quality (82 down to 50) that fits the byte budget. Grainy landscapes (foliage, gravel) that still don't fit get
 * a light smoothing pass first (sigma 0.6 to 1.0, invisible at phone sizes) before the quality drops further.
 */
async function encode(
  pipeline: () => Sharp,
  kind: "webp" | "jpeg",
  budget: number,
): Promise<{ data: Buffer; quality: number; smoothing: number }> {
  const tiers: [number, number[]][] = [
    [0, [82, 78, 74, 70, 66, 62, 58, 54, 50]],
    [0.6, [60, 56, 52, 48]],
    [0.8, [56, 52, 48, 44, 40]],
    [1, [48, 44, 40, 36]],
  ];
  for (const [smoothing, qualities] of tiers) {
    for (const quality of qualities) {
      const base = smoothing > 0 ? pipeline().blur(smoothing) : pipeline();
      const data =
        kind === "webp"
          ? await base.webp({ quality, effort: 6, smartSubsample: true }).toBuffer()
          : await base.jpeg({ quality, mozjpeg: true }).toBuffer();
      if (data.length <= budget) return { data, quality, smoothing };
    }
  }
  throw new Error(`cannot fit the ${budget}-byte budget`);
}

const hex = (n: number) => n.toString(16).padStart(2, "0");

/** Average colour of the photo (a 1x1 downscale): the placeholder shown while it loads. */
async function dominant(file: string): Promise<string> {
  const { data } = await sharp(file)
    .resize(1, 1, { fit: "cover" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const [r, g, b] = [data[0]!, data[1]!, data[2]!];
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase();
}

const manifest: Record<string, { n: number; color: string; alt: string }[]> = {};
const credits: string[] = [];
const report: string[] = [];

for (const [slug, list] of Object.entries(sources)) {
  mkdirSync(join(publicDir, slug), { recursive: true });
  manifest[slug] = [];
  credits.push(`\n## ${slug}\n`);
  for (const source of list) {
    const original = join(input, `${slug}-${source.n}.jpg`);
    statSync(original); // fails loudly if a download is missing
    // Centre crop to 4:3 (or the per-photo `position` from the sources file when the subject sits elsewhere).
    const crop = (w: number, h: number) => () =>
      sharp(original)
        .rotate()
        .resize(w, h, { fit: "cover", position: source.position ?? "centre" });
    const hero = await encode(crop(1600, 1200), "webp", BUDGET.hero);
    const card = await encode(crop(800, 600), "webp", BUDGET.card);
    const og = await encode(crop(660, 630), "jpeg", BUDGET.og);
    writeFileSync(join(publicDir, slug, `${source.n}-1600.webp`), hero.data);
    writeFileSync(join(publicDir, slug, `${source.n}-800.webp`), card.data);
    writeFileSync(join(publicDir, slug, `${source.n}-og.jpg`), og.data);
    const color = await dominant(original);
    manifest[slug].push({ n: source.n, color, alt: source.alt });
    credits.push(
      `- \`${slug}/${source.n}\`: ${source.alt}. [Source](${source.page}), photo by ${source.photographer}` +
        (source.username
          ? ` ([@${source.username}](https://unsplash.com/@${source.username}))`
          : ""),
    );
    report.push(
      `${slug}/${source.n}: 1600w ${(hero.data.length / 1024).toFixed(0)} KB (q${hero.quality}${hero.smoothing ? ` s${hero.smoothing}` : ""}), ` +
        `800w ${(card.data.length / 1024).toFixed(0)} KB (q${card.quality}${card.smoothing ? ` s${card.smoothing}` : ""}), og ${(og.data.length / 1024).toFixed(0)} KB, ${color}`,
    );
  }
}

const ts = `// GENERATED by apps/web/scripts/build-covers.mts from scripts/covers.sources.json. Do not edit by hand.
// Curated activity photos (Unsplash License), pre-sized to 1600w and 800w WebP (4:3) with a dominant colour.

export interface LibraryPhoto {
  /** Position in the category (1-based); the preset id is "<slug>/<n>". */
  n: number;
  /** Dominant colour, the placeholder while the photo loads. */
  color: string;
  /** What the photo shows, for alt text where a cover isn't decorative. */
  alt: string;
}

export const COVER_LIBRARY = ${JSON.stringify(manifest, null, 2)} as const satisfies Record<string, readonly LibraryPhoto[]>;
`;
writeFileSync(
  manifestFile,
  await format(ts, { ...(await resolveConfig(manifestFile)), parser: "typescript" }),
);

const md = `# Cover photo credits

Curated activity covers for Mahol plans (docs/design.md 2.7.4). Every photo is from [Unsplash](https://unsplash.com)
under the [Unsplash License](https://unsplash.com/license): free for commercial use, no attribution required. We keep
the source and photographer anyway. Activities, places and objects only, with no identifiable faces.

Files: \`<category>/<n>-1600.webp\` (hero), \`<n>-800.webp\` (cards), \`<n>-og.jpg\` (link previews). Regenerate with
\`pnpm --filter @mahol/web covers <originals folder>\` (sources in \`apps/web/scripts/covers.sources.json\`).
${credits.join("\n")}
`;
writeFileSync(
  join(publicDir, "CREDITS.md"),
  await format(md, { parser: "markdown", proseWrap: "preserve" }),
);

console.log(report.join("\n"));

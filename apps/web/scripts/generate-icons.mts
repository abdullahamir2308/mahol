/**
 * Generates the PWA icons, favicon and logo lockups into apps/web/public from the brand sources.
 *   pnpm --filter @mahol/web icons
 * Outputs (committed, so builds do not need this step):
 *   icons/icon-192.png, icons/icon-512.png          purpose "any": dark rounded app icon
 *   icons/maskable-192.png, icons/maskable-512.png  purpose "maskable": dark full-bleed, mark inside the safe zone
 *   icons/apple-touch-icon.png (180)                iOS (full-bleed; iOS rounds it)
 *   icons/favicon-32.png, favicon.ico (32 + 48)
 *   brand/lockup-en.png, brand/lockup-ur.png        real lockups cropped from brand/primary-logo.png and lockups.png
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareWithBrand, ico, iconSvg, lockups, png, PUBLIC_DIR } from "./lib/icons.mts";

const icons = join(PUBLIC_DIR, "icons");
const brand = join(PUBLIC_DIR, "brand");
mkdirSync(icons, { recursive: true });
mkdirSync(brand, { recursive: true });

const diff = await compareWithBrand();
console.log(`render vs brand/app-icon.png: mean abs diff ${diff.toFixed(2)} / 255`);
if (diff > 4) {
  console.error(
    "The rendered icon no longer matches the brand icon. Check packages/ui/src/brand/geometry.ts.",
  );
  process.exit(1);
}

const write = async (file: string, svg: Buffer, size: number) => {
  writeFileSync(join(icons, file), await png(svg, size));
  console.log(`icons/${file}`);
};
await write("icon-192.png", iconSvg(192), 192);
await write("icon-512.png", iconSvg(512), 512);
await write("maskable-192.png", iconSvg(192, { maskable: true }), 192);
await write("maskable-512.png", iconSvg(512, { maskable: true }), 512);
await write("apple-touch-icon.png", iconSvg(180, { maskable: true }), 180);
await write("favicon-32.png", iconSvg(32), 32);
writeFileSync(
  join(PUBLIC_DIR, "favicon.ico"),
  ico([
    { size: 32, data: await png(iconSvg(32), 32) },
    { size: 48, data: await png(iconSvg(48), 48) },
  ]),
);
console.log("favicon.ico");

for (const { file, width, height, buffer } of await lockups()) {
  writeFileSync(join(brand, file), buffer);
  console.log(`brand/${file}  ${width}x${height}`);
}

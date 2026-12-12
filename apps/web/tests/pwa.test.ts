import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import en from "../../../packages/i18n/messages/en.json";
import { color, colorDark } from "../../../packages/ui/tokens";
import { compareWithBrand, ico, iconSvg, lockups, png } from "../scripts/lib/icons.mts";
import { renderOfflineHtml } from "../scripts/offline-html.mts";

const publicPath = (p: string) => fileURLToPath(new URL(`../public/${p}`, import.meta.url));
const manifest = JSON.parse(readFileSync(publicPath("manifest.webmanifest"), "utf8")) as {
  id: string;
  name: string;
  short_name: string;
  description: string;
  start_url: string;
  scope: string;
  display: string;
  background_color: string;
  theme_color: string;
  icons: { src: string; sizes: string; type: string; purpose: string }[];
};

describe("web app manifest", () => {
  it("is installable: name, standalone display, start_url inside scope", () => {
    expect(manifest.name).toBe(en.brand.name);
    expect(manifest.short_name).toBe(en.brand.name);
    expect(manifest.description).toBe(en.brand.tagline);
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url.startsWith(manifest.scope)).toBe(true);
    expect(manifest.id).toBe("/");
  });

  it("uses the brand colours: dark splash (dark.canvas), cream theme (canvas)", () => {
    expect(manifest.background_color.toLowerCase()).toBe(colorDark.canvas.toLowerCase());
    expect(manifest.theme_color.toLowerCase()).toBe(color.canvas.toLowerCase());
  });

  it("lists any + maskable icons at 192 and 512, and every file exists with the declared size", async () => {
    const combos = manifest.icons.map((i) => `${i.purpose}:${i.sizes}`).sort();
    expect(combos).toEqual(["any:192x192", "any:512x512", "maskable:192x192", "maskable:512x512"]);
    for (const icon of manifest.icons) {
      const file = publicPath(icon.src.replace(/^\//, ""));
      expect(existsSync(file), icon.src).toBe(true);
      const meta = await sharp(file).metadata();
      expect(`${meta.width}x${meta.height}`).toBe(icon.sizes);
      expect(meta.format).toBe("png");
      expect(icon.type).toBe("image/png");
    }
  });

  it("maskable icons are full-bleed dark with the mark inside the 80% safe zone; 'any' icons have transparent corners", async () => {
    const corner = async (file: string) =>
      (
        await sharp(publicPath(file))
          .ensureAlpha()
          .extract({ left: 0, top: 0, width: 1, height: 1 })
          .raw()
          .toBuffer()
      )[3];
    expect(await corner("icons/maskable-512.png")).toBe(255); // opaque: the OS applies its own mask
    expect(await corner("icons/icon-512.png")).toBe(0); // transparent rounded corner

    // Safe zone: nothing but the dark background outside the central 80% circle.
    const { data, info } = await sharp(publicPath("icons/maskable-512.png"))
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const c = info.width / 2;
    const safe = 0.4 * info.width;
    const bg = [0x17, 0x14, 0x1f];
    let outside = 0;
    for (let y = 0; y < info.height; y += 2) {
      for (let x = 0; x < info.width; x += 2) {
        if (Math.hypot(x - c, y - c) <= safe) continue;
        const i = (y * info.width + x) * 3;
        if (
          Math.abs(data[i]! - bg[0]!) > 6 ||
          Math.abs(data[i + 1]! - bg[1]!) > 6 ||
          Math.abs(data[i + 2]! - bg[2]!) > 6
        )
          outside++;
      }
    }
    expect(outside).toBe(0);
  });

  it("has an apple-touch-icon (180) and favicons (png + ico)", async () => {
    expect((await sharp(publicPath("icons/apple-touch-icon.png")).metadata()).width).toBe(180);
    expect((await sharp(publicPath("icons/favicon-32.png")).metadata()).width).toBe(32);
    const icoFile = readFileSync(publicPath("favicon.ico"));
    expect(icoFile.readUInt16LE(2)).toBe(1); // type: icon
    expect(icoFile.readUInt16LE(4)).toBe(2); // two images
  });
});

describe("icon generation", () => {
  it("the rendered icon matches the dark icon in brand/app-icon.png (mean abs diff <= 4/255)", async () => {
    expect(await compareWithBrand()).toBeLessThanOrEqual(4);
  });

  it("the comparison is sensitive: a clearly wrong corner radius scores worse", async () => {
    const right = await compareWithBrand();
    const wrong = await compareWithBrand({ radius: 0.5 });
    expect(wrong).toBeGreaterThan(right * 2);
  });

  it("committed icons are exactly what the script would generate", async () => {
    const fresh = await png(iconSvg(192), 192);
    const onDisk = readFileSync(publicPath("icons/icon-192.png"));
    const a = await sharp(fresh).raw().toBuffer();
    const b = await sharp(onDisk).raw().toBuffer();
    expect(Buffer.compare(a, b)).toBe(0);
  });

  it("ico() writes a valid container with PNG payloads", async () => {
    const a = await png(iconSvg(32), 32);
    const file = ico([{ size: 32, data: a }]);
    expect(file.readUInt16LE(4)).toBe(1);
    expect(file.readUInt32LE(8 + 6)).toBe(a.length); // image size field of the first entry
    expect(file.subarray(file.readUInt32LE(18)).subarray(0, 8).toString("hex")).toBe(
      "89504e470d0a1a0a",
    ); // PNG signature
  });

  it("lockups are cropped from the real brand sheets with clear space, on the canvas colour", async () => {
    const result = await lockups();
    expect(result.map((l) => l.file)).toEqual(["lockup-en.png", "lockup-ur.png"]);
    for (const l of result) {
      const px = await sharp(l.buffer)
        .extract({ left: 0, top: 0, width: 1, height: 1 })
        .raw()
        .toBuffer();
      expect([...px.subarray(0, 3)]).toEqual([0xfb, 0xf6, 0xee]); // canvas
      expect(l.width).toBeGreaterThan(l.height);
      const onDisk = await sharp(publicPath(`brand/${l.file}`)).metadata();
      expect(onDisk.width).toBe(l.width);
    }
  });
});

describe("offline page", () => {
  const html = readFileSync(publicPath("offline.html"), "utf8");

  it("is generated from the catalogs (public/offline.html is in sync)", async () => {
    expect(html).toBe(await renderOfflineHtml());
  });

  it("contains the English and Urdu copy from the catalogs, with the right lang and dir", () => {
    expect(html).toContain('<section lang="en" dir="ltr" data-locale="en">');
    expect(html).toContain('<section lang="ur" dir="rtl" data-locale="ur" hidden>');
    expect(html).toContain(en.offline.title);
    expect(html).toContain("آپ آف لائن ہیں");
    expect(html).toContain(en.offline.body.replace("{brand}", en.brand.name));
    expect(html).toContain("ماحول کو انٹرنیٹ چاہیے");
  });

  it("needs no network: no external URLs, scripts or stylesheets", () => {
    expect(html).not.toMatch(/(?:src|href)="https?:/);
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toMatch(/<link[^>]+rel="stylesheet"/);
  });

  it("has a retry button and uses only token colours", () => {
    expect(html).toContain("data-retry");
    const hexes = new Set(html.match(/#[0-9A-Fa-f]{6}\b/g)?.map((h) => h.toUpperCase()));
    const allowed = new Set(
      Object.values(color).flatMap((c) =>
        typeof c === "string" ? [c.toUpperCase()] : Object.values(c).map((v) => v.toUpperCase()),
      ),
    );
    for (const hex of hexes) expect(allowed.has(hex), `${hex} is not a brand token`).toBe(true);
  });
});

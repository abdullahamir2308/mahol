import { autoCoverIndex } from "@mahol/core";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COVER_LIBRARY } from "./library";
import {
  autoLibraryPhoto,
  libraryFor,
  libraryPhoto,
  libraryVariantPath,
  resolveCover,
  uploadVariantUrl,
} from "./resolve";

const PLAN = "b1e894ce-effd-48cd-b472-14a9ee37cbb2";
const PUBLIC = join(__dirname, "../../public");

describe("curated library", () => {
  it("has 4–6 photos per launch category with a colour and alt text", () => {
    for (const [slug, photos] of Object.entries(COVER_LIBRARY)) {
      expect(photos.length, slug).toBeGreaterThanOrEqual(4);
      expect(photos.length, slug).toBeLessThanOrEqual(6);
      photos.forEach((p, i) => {
        expect(p.n).toBe(i + 1);
        expect(p.color).toMatch(/^#[0-9A-F]{6}$/);
        expect(p.alt.length).toBeGreaterThan(5);
      });
    }
  });

  it("every photo ships its variants within the budgets (card ≤ 70 KB, hero ≤ 180 KB)", () => {
    for (const [slug, photos] of Object.entries(COVER_LIBRARY)) {
      for (const p of photos) {
        const card = join(PUBLIC, libraryVariantPath(slug, p.n, 800));
        const hero = join(PUBLIC, libraryVariantPath(slug, p.n, 1600));
        const og = join(PUBLIC, libraryVariantPath(slug, p.n, "og"));
        expect(existsSync(card) && existsSync(hero) && existsSync(og), `${slug}/${p.n}`).toBe(true);
        expect(statSync(card).size).toBeLessThanOrEqual(70 * 1024);
        expect(statSync(hero).size).toBeLessThanOrEqual(180 * 1024);
      }
    }
  });
});

describe("resolveCover", () => {
  it("prefers the upload, then the chosen preset, then an automatic library photo", () => {
    expect(
      resolveCover({
        id: PLAN,
        categorySlug: "sports",
        coverPath: `${PLAN}/k`,
        coverColor: "#112233",
      }),
    ).toEqual({ kind: "upload", base: `${PLAN}/k`, color: "#112233" });
    expect(
      resolveCover({ id: PLAN, categorySlug: "sports", coverPreset: "travel-trips/2" }),
    ).toMatchObject({
      kind: "library",
      slug: "travel-trips",
      n: 2,
      auto: false,
    });
    const auto = resolveCover({ id: PLAN, categorySlug: "sports" });
    expect(auto).toMatchObject({ kind: "library", slug: "sports", auto: true });
    expect(auto.kind === "library" && auto.n).toBe(
      autoCoverIndex(PLAN, libraryFor("sports").length),
    );
  });

  it("an unknown preset falls back to the automatic photo", () => {
    expect(
      resolveCover({ id: PLAN, categorySlug: "sports", coverPreset: "sports/99" }),
    ).toMatchObject({
      kind: "library",
      auto: true,
    });
  });

  it("restricted plans and categories without a library get the brand fallback", () => {
    expect(
      resolveCover({ id: PLAN, categorySlug: "sports", coverPath: `${PLAN}/k`, restricted: true }),
    ).toEqual({ kind: "none" });
    expect(resolveCover({ id: PLAN, categorySlug: "food" })).toEqual({ kind: "none" });
    expect(resolveCover({ id: PLAN, categorySlug: null })).toEqual({ kind: "none" });
  });

  it("libraryPhoto/autoLibraryPhoto", () => {
    expect(libraryPhoto("sports/1")).toMatchObject({ slug: "sports", n: 1 });
    expect(libraryPhoto("__proto__/1")).toBeNull();
    expect(autoLibraryPhoto(PLAN, "bikes-cars")?.slug).toBe("bikes-cars");
  });
});

describe("URLs", () => {
  it("library variants are static files", () => {
    expect(libraryVariantPath("sports", 2, 800)).toBe("/covers/sports/2-800.webp");
    expect(libraryVariantPath("sports", 2, "og")).toBe("/covers/sports/2-og.jpg");
  });

  it("upload variants are public bucket URLs", () => {
    expect(uploadVariantUrl("http://127.0.0.1:54321/", `${PLAN}/abc12345`, 1600)).toBe(
      `http://127.0.0.1:54321/storage/v1/object/public/plan-covers/${PLAN}/abc12345-1600.webp`,
    );
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COVER_SIZES, coverSource, planCover } from "./image";

const PLAN = "b1e894ce-effd-48cd-b472-14a9ee37cbb2";

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co"));
afterEach(() => vi.unstubAllEnvs());

describe("coverSource", () => {
  it("the hero uses the library's pre-sized WebP variants (no optimiser on the LCP path)", () => {
    const src = coverSource(
      { kind: "library", slug: "sports", n: 2, color: "#000000", alt: "", auto: false },
      COVER_SIZES.hero,
      { presized: true },
    );
    expect(src).toEqual({
      src: "/covers/sports/2-800.webp",
      srcSet: "/covers/sports/2-800.webp 800w, /covers/sports/2-1600.webp 1600w",
      width: 1600,
      height: 1200,
    });
  });

  it("library photos go through the Next image optimiser with a responsive srcSet", () => {
    const src = coverSource(
      { kind: "library", slug: "sports", n: 2, color: "#112233", alt: "x", auto: true },
      COVER_SIZES.card,
    )!;
    expect(src).toMatchObject({ width: 1600, height: 1200 });
    expect(src.src).toContain("/_next/image?url=%2Fcovers%2Fsports%2F2-1600.webp");
    expect(src.srcSet).toMatch(/ 640w/);
    expect(src.srcSet).toMatch(/ 1920w|1600w|2048w/);
  });

  it("uploads use their pre-sized variants straight from the public bucket", () => {
    const src = coverSource(
      { kind: "upload", base: `${PLAN}/k1234567`, color: null },
      COVER_SIZES.hero,
    )!;
    const root = `https://abc.supabase.co/storage/v1/object/public/plan-covers/${PLAN}/k1234567`;
    expect(src).toEqual({
      src: `${root}-800.webp`,
      srcSet: `${root}-800.webp 800w, ${root}-1600.webp 1600w`,
      width: 1600,
      height: 1200,
    });
  });

  it("no cover means the brand fallback", () => {
    expect(coverSource({ kind: "none" }, COVER_SIZES.card)).toBeNull();
  });
});

describe("planCover", () => {
  it("resolves, sizes and returns the placeholder colour", () => {
    const out = planCover(
      { id: PLAN, categorySlug: "sports", coverPreset: "sports/1" },
      COVER_SIZES.card,
    );
    expect(out.cover?.src).toContain("sports%2F1-1600.webp");
    expect(out.color).toMatch(/^#[0-9A-F]{6}$/);
    expect(
      planCover({ id: PLAN, categorySlug: "sports", restricted: true }, COVER_SIZES.card),
    ).toEqual({
      resolved: { kind: "none" },
      cover: null,
      color: null,
    });
  });
});

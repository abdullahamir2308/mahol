import type { PublicPlan } from "@mahol/db";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { loadOgCover, ogCoverSource } from "./cover";

const base = {
  id: "11111111-1111-4111-8111-111111111111",
  restricted: false,
  category_slug: "sports",
  cover_path: null,
  cover_preset: null,
  cover_color: null,
} as unknown as PublicPlan;

describe("ogCoverSource", () => {
  it("has no photo for missing and restricted plans", () => {
    expect(ogCoverSource(null, "http://x")).toBeNull();
    expect(
      ogCoverSource(
        { id: base.id, audience: "women_only", restricted: true } as PublicPlan,
        "http://x",
      ),
    ).toBeNull();
  });

  it("uses the library JPEG for presets and automatic covers", () => {
    expect(ogCoverSource({ ...base, cover_preset: "sports/3" } as PublicPlan, "")).toMatchObject({
      kind: "library",
      path: "/covers/sports/3-og.jpg",
    });
    const auto = ogCoverSource(base, "");
    expect(auto?.kind).toBe("library");
    expect(auto && "path" in auto && auto.path).toMatch(/^\/covers\/sports\/\d-og\.jpg$/);
  });

  it("uses the 800px upload variant from the public bucket", () => {
    const source = ogCoverSource(
      { ...base, cover_path: `${base.id}/abc`, cover_color: "#112233" } as PublicPlan,
      "http://127.0.0.1:54321/",
    );
    expect(source).toEqual({
      kind: "upload",
      url: `http://127.0.0.1:54321/storage/v1/object/public/plan-covers/${base.id}/abc-800.webp`,
      color: "#112233",
    });
  });
});

describe("loadOgCover", () => {
  it("passes library JPEGs through as a data URL", async () => {
    const fetchImpl = vi.fn(async (_url: URL | string) => new Response(new Uint8Array([1, 2, 3])));
    const url = await loadOgCover(
      { kind: "library", path: "/covers/a/1-og.jpg", color: "#000000" },
      "http://o",
      fetchImpl,
    );
    expect(String(fetchImpl.mock.calls[0]![0])).toBe("http://o/covers/a/1-og.jpg");
    expect(url).toBe("data:image/jpeg;base64,AQID");
  });

  it("re-encodes uploads (WebP) to a 660x630 JPEG", async () => {
    const webp = await sharp({
      create: { width: 800, height: 600, channels: 3, background: "#aa3322" },
    })
      .webp()
      .toBuffer();
    const url = await loadOgCover(
      { kind: "upload", url: "http://s/x-800.webp", color: null },
      "http://o",
      async () => new Response(new Uint8Array(webp)),
    );
    const jpeg = Buffer.from(url!.replace("data:image/jpeg;base64,", ""), "base64");
    expect(await sharp(jpeg).metadata()).toMatchObject({ format: "jpeg", width: 660, height: 630 });
  });

  it("returns null on a failed or thrown fetch", async () => {
    const src = { kind: "library", path: "/c.jpg", color: "#000000" } as const;
    expect(
      await loadOgCover(src, "http://o", async () => new Response("", { status: 404 })),
    ).toBeNull();
    expect(
      await loadOgCover(src, "http://o", async () => {
        throw new Error("down");
      }),
    ).toBeNull();
    expect(await loadOgCover(null, "http://o")).toBeNull();
  });
});

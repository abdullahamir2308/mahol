import type { PublicPlan } from "@mahol/db";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { OG_MAX_INPUT_PIXELS, loadOgCover, ogCoverSource } from "./cover";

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

  it("re-encodes JPEG uploads (the iPhone fallback) too", async () => {
    const jpg = await sharp({
      create: { width: 800, height: 600, channels: 3, background: "#2233aa" },
    })
      .jpeg()
      .toBuffer();
    const url = await loadOgCover(
      { kind: "upload", url: "http://s/x-800.jpg", color: null },
      "http://o",
      async () => new Response(new Uint8Array(jpg)),
    );
    const out = Buffer.from(url!.replace("data:image/jpeg;base64,", ""), "base64");
    expect(await sharp(out).metadata()).toMatchObject({ width: 660, height: 630 });
  });

  it("refuses an upload with more pixels than a real variant (decompression bomb)", async () => {
    const big = await sharp({
      create: { width: 1700, height: 1200, channels: 3, background: "#ffffff" },
    })
      .webp({ quality: 1 })
      .toBuffer();
    expect(1700 * 1200).toBeGreaterThan(OG_MAX_INPUT_PIXELS);
    expect(
      await loadOgCover(
        { kind: "upload", url: "http://s/x-800.webp", color: null },
        "http://o",
        async () => new Response(new Uint8Array(big)),
      ),
    ).toBeNull();
  });

  it("refuses uploads that aren't WebP or JPEG, and skips the fetch body over 2 MB", async () => {
    const png = await sharp({
      create: { width: 80, height: 60, channels: 3, background: "#000000" },
    })
      .png()
      .toBuffer();
    const upload = { kind: "upload", url: "http://s/x-800.webp", color: null } as const;
    expect(
      await loadOgCover(upload, "http://o", async () => new Response(new Uint8Array(png))),
    ).toBeNull();
    const arrayBuffer = vi.fn();
    const huge = {
      ok: true,
      headers: new Headers({ "content-length": String(3 * 1024 * 1024) }),
      body: { cancel: vi.fn(async () => {}) },
      arrayBuffer,
    } as unknown as Response;
    expect(await loadOgCover(upload, "http://o", async () => huge)).toBeNull();
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(
      await loadOgCover(upload, "http://o", async () => new Response(new Uint8Array([1, 2, 3]))),
    ).toBeNull();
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

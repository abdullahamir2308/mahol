import { describe, expect, it } from "vitest";
import { coverChoiceSchema, createCoverUploadSchema, setPlanCoverSchema } from "./cover-schemas";
import {
  autoCoverIndex,
  coverBasePath,
  coverCropRect,
  coverObjectName,
  coverFormatOf,
  isCoverPathOf,
  newCoverKey,
  parseCoverPreset,
} from "./covers";

const PLAN = "b1e894ce-effd-48cd-b472-14a9ee37cbb2";

describe("coverChoiceSchema", () => {
  it("accepts auto, a preset and an upload", () => {
    expect(coverChoiceSchema.safeParse({ kind: "auto" }).success).toBe(true);
    expect(coverChoiceSchema.safeParse({ kind: "preset", id: "travel-trips/4" }).success).toBe(
      true,
    );
    expect(
      coverChoiceSchema.safeParse({ kind: "upload", key: "test-upload-key-0001", color: "#A1B2C3" })
        .success,
    ).toBe(true);
  });

  it("refuses tampered values (path traversal, bad colours, index 0, unknown kinds)", () => {
    for (const bad of [
      { kind: "preset", id: "../sports/1" },
      { kind: "preset", id: "sports/0" },
      { kind: "preset", id: "Sports/1" },
      { kind: "upload", key: "../../x", color: "#A1B2C3" },
      { kind: "upload", key: "short", color: "#A1B2C3" },
      { kind: "upload", key: "test-upload-key-0001", color: "red" },
      { kind: "url", src: "https://evil.example/x.png" },
    ]) {
      expect(coverChoiceSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("setPlanCoverSchema needs a uuid plan id", () => {
    expect(setPlanCoverSchema.safeParse({ planId: "x", cover: { kind: "auto" } }).success).toBe(
      false,
    );
    expect(setPlanCoverSchema.safeParse({ planId: PLAN, cover: { kind: "auto" } }).success).toBe(
      true,
    );
  });
});

describe("paths", () => {
  it("builds the base path and variant names", () => {
    const base = coverBasePath(PLAN, "test-upload-key-0001");
    expect(base).toBe(`${PLAN}/test-upload-key-0001`);
    expect(coverObjectName(base, 800)).toBe(`${PLAN}/test-upload-key-0001-800.webp`);
    expect(coverObjectName(base, 1600)).toBe(`${PLAN}/test-upload-key-0001-1600.webp`);
  });

  it("JPEG uploads (WebKit) carry a .jpg base and .jpg variants", () => {
    const base = coverBasePath(PLAN, "test-upload-key-0001", "jpeg");
    expect(base).toBe(`${PLAN}/test-upload-key-0001.jpg`);
    expect(coverFormatOf(base)).toBe("jpeg");
    expect(coverFormatOf(`${PLAN}/test-upload-key-0001`)).toBe("webp");
    expect(coverObjectName(base, 800)).toBe(`${PLAN}/test-upload-key-0001-800.jpg`);
    expect(coverObjectName(base, 1600)).toBe(`${PLAN}/test-upload-key-0001-1600.jpg`);
    expect(isCoverPathOf(PLAN, base)).toBe(true);
    expect(isCoverPathOf(PLAN, `${PLAN}/test-upload-key-0001.png`)).toBe(false);
  });

  it("upload schemas lowercase the plan id and default the format to WebP", () => {
    const parsed = createCoverUploadSchema.parse({ planId: PLAN.toUpperCase() });
    expect(parsed).toEqual({ planId: PLAN, format: "webp" });
    expect(createCoverUploadSchema.safeParse({ planId: PLAN, format: "png" }).success).toBe(false);
    const choice = setPlanCoverSchema.parse({
      planId: PLAN.toUpperCase(),
      cover: { kind: "upload", key: "test-upload-key-0001", color: "#112233", format: "jpeg" },
    });
    expect(choice.planId).toBe(PLAN);
    expect(choice.cover).toMatchObject({ format: "jpeg" });
  });

  it("isCoverPathOf: only this plan's folder and a plain key", () => {
    expect(isCoverPathOf(PLAN, `${PLAN}/test-upload-key-0001`)).toBe(true);
    expect(isCoverPathOf(PLAN, `00000000-0000-0000-0000-000000000000/test-upload-key-0001`)).toBe(
      false,
    );
    expect(isCoverPathOf(PLAN, `${PLAN}/a/b`)).toBe(false);
    expect(isCoverPathOf(PLAN, null)).toBe(false);
  });

  it("parseCoverPreset", () => {
    expect(parseCoverPreset("bikes-cars/6")).toEqual({ slug: "bikes-cars", n: 6 });
    expect(parseCoverPreset("bikes-cars")).toBeNull();
    expect(parseCoverPreset(null)).toBeNull();
  });

  it("newCoverKey is 22 URL-safe characters", () => {
    const key = newCoverKey((b) => b.map((_, i) => i * 37));
    expect(key).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });
});

describe("autoCoverIndex", () => {
  it("is deterministic, in range and spreads plans across the library", () => {
    expect(autoCoverIndex(PLAN, 6)).toBe(autoCoverIndex(PLAN, 6));
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const id = `${i.toString(16).padStart(8, "0")}-effd-48cd-b472-14a9ee37cbb2`;
      const n = autoCoverIndex(id, 6);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(6);
      seen.add(n);
    }
    expect(seen.size).toBe(6);
  });

  it("returns 0 when there is no library", () => {
    expect(autoCoverIndex(PLAN, 0)).toBe(0);
  });
});

describe("coverCropRect", () => {
  it("crops a landscape photo to 4:3 around the focus", () => {
    expect(coverCropRect(4000, 2000, { x: 50, y: 50 })).toEqual({
      sx: 667,
      sy: 0,
      sw: 2667,
      sh: 2000,
    });
    expect(coverCropRect(4000, 2000, { x: 0, y: 50 }).sx).toBe(0);
    expect(coverCropRect(4000, 2000, { x: 100, y: 50 }).sx).toBe(1333);
  });

  it("crops a portrait photo vertically and clamps bad focus values", () => {
    expect(coverCropRect(1200, 2000, { x: 50, y: 0 })).toEqual({ sx: 0, sy: 0, sw: 1200, sh: 900 });
    expect(coverCropRect(1200, 2000, { x: 50, y: 500 }).sy).toBe(1100);
    expect(coverCropRect(1200, 2000, { x: 50, y: Number.NaN }).sy).toBe(550);
  });
});

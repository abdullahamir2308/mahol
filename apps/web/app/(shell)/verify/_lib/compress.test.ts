import { describe, expect, it, vi } from "vitest";
import {
  checkInput,
  compressImage,
  CompressFailure,
  encodeWithinBudget,
  randomObjectId,
  type CompressEnv,
} from "./compress";

const blobOf = (size: number) => new Blob([new Uint8Array(size)], { type: "image/jpeg" });

function fakeEnv(width: number, height: number, sizeAt: (q: number) => number) {
  const close = vi.fn();
  const render = vi.fn(async (_image: unknown, _size: unknown, quality: number) =>
    blobOf(sizeAt(quality)),
  );
  const env: CompressEnv = {
    decode: vi.fn(async () => ({ width, height, close })),
    render,
  };
  return { env, render, close };
}

describe("checkInput", () => {
  it("accepts phone photo types and pickers that report no type", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", ""]) {
      expect(checkInput({ type, size: 3_000_000 })).toBeNull();
    }
  });
  it("refuses other types, empty and huge files", () => {
    expect(checkInput({ type: "application/pdf", size: 10 })).toBe("file_type");
    expect(checkInput({ type: "image/svg+xml", size: 10 })).toBe("file_type");
    expect(checkInput({ type: "image/jpeg", size: 0 })).toBe("decode");
    expect(checkInput({ type: "image/jpeg", size: 26 * 1024 * 1024 })).toBe("file_large");
  });
});

describe("encodeWithinBudget", () => {
  it("returns the first quality that fits the target", async () => {
    const encode = vi.fn(async (q: number) => blobOf(q > 0.8 ? 2_000_000 : 900_000));
    const blob = await encodeWithinBudget(encode);
    expect(blob.size).toBe(900_000);
    expect(encode.mock.calls.map((c) => c[0])).toEqual([0.86, 0.78]);
  });

  it("falls back to the smallest result under the bucket limit", async () => {
    const blob = await encodeWithinBudget(async (q) => blobOf(Math.round(4_000_000 * q)));
    expect(blob.size).toBe(2_000_000);
  });

  it("gives up with file_large when nothing fits the bucket", async () => {
    await expect(encodeWithinBudget(async () => blobOf(6 * 1024 * 1024))).rejects.toMatchObject({
      code: "file_large",
    });
  });
});

describe("compressImage", () => {
  it("scales a 4000x3000 photo to 1600x1200 JPEG and frees the bitmap", async () => {
    const { env, render, close } = fakeEnv(4000, 3000, () => 500_000);
    const file = new Blob([new Uint8Array(4_000_000)], { type: "image/jpeg" });
    const out = await compressImage(file, env);
    expect(out).toMatchObject({ width: 1600, height: 1200 });
    expect(out.blob.size).toBe(500_000);
    expect(render).toHaveBeenCalledWith(expect.anything(), { width: 1600, height: 1200 }, 0.86);
    expect(close).toHaveBeenCalled();
  });

  it("never upscales small images", async () => {
    const { env } = fakeEnv(640, 480, () => 100_000);
    const out = await compressImage(blobOf(50_000), env);
    expect(out).toMatchObject({ width: 640, height: 480 });
  });

  it("reports undecodable files as decode errors", async () => {
    const env: CompressEnv = {
      decode: async () => {
        throw new Error("bad");
      },
      render: async () => blobOf(1),
    };
    await expect(compressImage(blobOf(10), env)).rejects.toBeInstanceOf(CompressFailure);
    await expect(compressImage(blobOf(10), env)).rejects.toMatchObject({ code: "decode" });
    const zero = fakeEnv(0, 0, () => 1);
    await expect(compressImage(blobOf(10), zero.env)).rejects.toMatchObject({ code: "decode" });
    expect(zero.close).toHaveBeenCalled();
  });

  it("checks the type before decoding", async () => {
    const { env } = fakeEnv(10, 10, () => 1);
    await expect(
      compressImage(new Blob(["%PDF"], { type: "application/pdf" }), env),
    ).rejects.toMatchObject({ code: "file_type" });
    expect(env.decode).not.toHaveBeenCalled();
  });
});

describe("randomObjectId", () => {
  it("is 22 base64url characters", () => {
    expect(randomObjectId()).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(randomObjectId(new Uint8Array(16).fill(255))).toBe("_____________________w");
    expect(randomObjectId()).not.toBe(randomObjectId());
  });
});

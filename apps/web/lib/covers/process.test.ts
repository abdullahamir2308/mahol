import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoverError, decodeCover, encodeCover, isAcceptedCoverFile } from "./process";

/** Node has no canvas: a fake that records draws and answers toBlob from a plan. */
interface FakeCanvas {
  width: number;
  height: number;
  draws: unknown[][];
  getContext: () => unknown;
  toBlob: (cb: (b: Blob | null) => void, type: string, q: number) => void;
}

let canvases: FakeCanvas[] = [];
let blobFor: (c: FakeCanvas, type: string, q: number) => Blob | null;

function fakeBlob(size: number, type: string): Blob {
  return { size, type } as Blob;
}

beforeEach(() => {
  canvases = [];
  blobFor = (_c, type) => fakeBlob(100_000, type);
  vi.stubGlobal("document", {
    createElement: () => {
      const c: FakeCanvas = {
        width: 0,
        height: 0,
        draws: [],
        getContext: () => ({
          drawImage: (...args: unknown[]) => c.draws.push(args),
          getImageData: () => ({ data: [240, 74, 34, 255] }),
        }),
        toBlob: (cb, type, q) => cb(blobFor(c, type, q)),
      };
      canvases.push(c);
      return c;
    },
  });
  vi.stubGlobal("URL", { createObjectURL: () => "blob:preview", revokeObjectURL: vi.fn() });
});

afterEach(() => vi.unstubAllGlobals());

const bitmap = { width: 4000, height: 2000, close: vi.fn() } as unknown as ImageBitmap;
const file = (type: string, name = "p.jpg", size = 3_000_000) => ({ type, name, size }) as File;

describe("isAcceptedCoverFile", () => {
  it("accepts JPEG, PNG, WebP and HEIC (also HEIC without a MIME type)", () => {
    for (const t of ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]) {
      expect(isAcceptedCoverFile(file(t))).toBe(true);
    }
    expect(isAcceptedCoverFile(file("", "IMG_0001.HEIC"))).toBe(true);
    expect(isAcceptedCoverFile(file("image/gif"))).toBe(false);
    expect(isAcceptedCoverFile(file("image/svg+xml", "x.svg"))).toBe(false);
  });
});

describe("decodeCover", () => {
  it("refuses other formats and huge files before decoding", async () => {
    await expect(decodeCover(file("application/pdf", "a.pdf"))).rejects.toEqual(
      new CoverError("unsupported"),
    );
    await expect(decodeCover(file("image/jpeg", "a.jpg", 30_000_000))).rejects.toEqual(
      new CoverError("tooLarge"),
    );
  });

  it("an undecodable file (HEIC on a browser without HEIC) is 'unsupported'", async () => {
    vi.stubGlobal("createImageBitmap", async () => {
      throw new Error("decode");
    });
    await expect(decodeCover(file("image/heic", "a.heic"))).rejects.toMatchObject({
      code: "unsupported",
    });
  });

  it("applies EXIF orientation, makes a ≤1200px preview and a dominant colour", async () => {
    const create = vi.fn(async () => bitmap);
    vi.stubGlobal("createImageBitmap", create);
    const decoded = await decodeCover(file("image/jpeg"));
    expect(create).toHaveBeenCalledWith(expect.anything(), { imageOrientation: "from-image" });
    expect(canvases[0]).toMatchObject({ width: 1200, height: 600 });
    expect(decoded).toMatchObject({ width: 4000, height: 2000, previewUrl: "blob:preview" });
    expect(decoded.color).toBe("#F04A22");
  });
});

describe("encodeCover", () => {
  it("crops 4:3 around the focus and encodes 800 and 1600 WebP (re-encoding strips EXIF)", async () => {
    const out = await encodeCover({ bitmap, width: 4000, height: 2000 }, { x: 0, y: 50 });
    expect(canvases.map((c) => [c.width, c.height])).toEqual([
      [800, 600],
      [1600, 1200],
    ]);
    expect(canvases[0]!.draws[0]).toEqual([bitmap, 0, 0, 2667, 2000, 0, 0, 800, 600]);
    expect(out[800].type).toBe("image/webp");
    expect(out[1600].type).toBe("image/webp");
  });

  it("lowers the quality until a variant fits in 2 MB", async () => {
    const qualities: number[] = [];
    blobFor = (_c, type, q) => {
      qualities.push(Number(q.toFixed(2)));
      return fakeBlob(q > 0.65 ? 3_000_000 : 1_000_000, type);
    };
    await encodeCover({ bitmap, width: 4000, height: 2000 }, { x: 50, y: 50 });
    expect(qualities.slice(0, 3)).toEqual([0.82, 0.72, 0.62]);
  });

  it("gives up with 'tooLarge' when even the lowest quality is over the limit", async () => {
    blobFor = (_c, type) => fakeBlob(3_000_000, type);
    await expect(
      encodeCover({ bitmap, width: 4000, height: 2000 }, { x: 50, y: 50 }),
    ).rejects.toMatchObject({ code: "tooLarge" });
  });

  it("WebKit: toBlob('image/webp') returns PNG, so both variants are JPEG at q 0.82", async () => {
    const calls: [string, number][] = [];
    blobFor = (_c, type, q) => {
      calls.push([type, Number(q.toFixed(2))]);
      return fakeBlob(200_000, type === "image/webp" ? "image/png" : type);
    };
    const out = await encodeCover({ bitmap, width: 4000, height: 2000 }, { x: 50, y: 50 });
    expect(out.format).toBe("jpeg");
    expect(out[800].type).toBe("image/jpeg");
    expect(out[1600].type).toBe("image/jpeg");
    // One WebP probe, then JPEG only (the 1600w variant doesn't probe WebP again).
    expect(calls).toEqual([
      ["image/webp", 0.82],
      ["image/jpeg", 0.82],
      ["image/jpeg", 0.82],
    ]);
  });

  it("falls back to JPEG when toBlob('image/webp') returns null", async () => {
    blobFor = (_c, type) => (type === "image/webp" ? null : fakeBlob(200_000, type));
    const out = await encodeCover({ bitmap, width: 4000, height: 2000 }, { x: 50, y: 50 });
    expect(out.format).toBe("jpeg");
    expect(out[1600].type).toBe("image/jpeg");
  });

  it("WebP-capable browsers report format 'webp'", async () => {
    const out = await encodeCover({ bitmap, width: 4000, height: 2000 }, { x: 50, y: 50 });
    expect(out.format).toBe("webp");
  });

  it("a browser that can encode neither WebP nor JPEG is 'unsupported'", async () => {
    blobFor = () => fakeBlob(1000, "image/png");
    await expect(
      encodeCover({ bitmap, width: 4000, height: 2000 }, { x: 50, y: 50 }),
    ).rejects.toMatchObject({ code: "unsupported" });
  });

  it("a canvas that encodes nothing is 'failed'", async () => {
    blobFor = () => null;
    await expect(
      encodeCover({ bitmap, width: 4000, height: 2000 }, { x: 50, y: 50 }),
    ).rejects.toMatchObject({ code: "failed" });
  });
});

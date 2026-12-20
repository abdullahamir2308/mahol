import {
  fitWithin,
  VERIFICATION_BUCKET_MAX_BYTES,
  VERIFICATION_INPUT_MAX_BYTES,
  VERIFICATION_JPEG_QUALITIES,
  VERIFICATION_MAX_EDGE,
  VERIFICATION_TARGET_BYTES,
} from "@mahol/core";

/**
 * Client-side compression for S16 uploads (W2.5): decode -> scale to ≤ 1600 px on the long edge ->
 * JPEG, stepping the quality down until the photo is ≤ ~1.2 MB. Re-encoding drops EXIF (GPS, device)
 * before anything leaves the phone. The browser parts take their globals as arguments, so the logic
 * is unit-tested in Node.
 */

export type CompressError = "file_type" | "file_large" | "decode";

export class CompressFailure extends Error {
  constructor(readonly code: CompressError) {
    super(code);
    this.name = "CompressFailure";
  }
}

const ACCEPTED = /^image\/(jpeg|png|webp|heic|heif|avif|gif|bmp)$/i;

/** Type and size checks before decoding. Some Android pickers report no type: let the decoder try. */
export function checkInput(file: { type: string; size: number }): CompressError | null {
  if (file.type && !ACCEPTED.test(file.type)) return "file_type";
  if (file.size > VERIFICATION_INPUT_MAX_BYTES) return "file_large";
  if (file.size === 0) return "decode";
  return null;
}

/**
 * Encodes at each quality in turn and returns the first result within `targetBytes`; if none fits,
 * the smallest one that still fits the bucket. Throws `file_large` when even that is too big.
 */
export async function encodeWithinBudget(
  encode: (quality: number) => Promise<Blob>,
  qualities: readonly number[] = VERIFICATION_JPEG_QUALITIES,
  targetBytes: number = VERIFICATION_TARGET_BYTES,
  maxBytes: number = VERIFICATION_BUCKET_MAX_BYTES,
): Promise<Blob> {
  let smallest: Blob | null = null;
  for (const quality of qualities) {
    const blob = await encode(quality);
    if (blob.size <= targetBytes) return blob;
    if (!smallest || blob.size < smallest.size) smallest = blob;
  }
  if (smallest && smallest.size <= maxBytes) return smallest;
  throw new CompressFailure("file_large");
}

interface Drawable {
  width: number;
  height: number;
  close?: () => void;
}

export interface CompressEnv {
  /** createImageBitmap with EXIF orientation applied. */
  decode(file: Blob): Promise<Drawable>;
  /** Draws `image` at `size` on a white background and encodes a JPEG at `quality`. */
  render(image: Drawable, size: { width: number; height: number }, quality: number): Promise<Blob>;
}

export async function compressImage(
  file: Blob,
  env: CompressEnv,
  maxEdge: number = VERIFICATION_MAX_EDGE,
): Promise<{ blob: Blob; width: number; height: number }> {
  const problem = checkInput(file);
  if (problem) throw new CompressFailure(problem);
  let image: Drawable;
  try {
    image = await env.decode(file);
  } catch {
    throw new CompressFailure("decode");
  }
  try {
    if (!(image.width > 0 && image.height > 0)) throw new CompressFailure("decode");
    const size = fitWithin(image.width, image.height, maxEdge);
    const blob = await encodeWithinBudget((quality) => env.render(image, size, quality));
    return { blob, ...size };
  } finally {
    image.close?.();
  }
}

/** The real browser implementation (createImageBitmap + canvas). */
export function browserCompressEnv(): CompressEnv {
  return {
    decode: (file) => createImageBitmap(file, { imageOrientation: "from-image" }),
    render: (image, size, quality) =>
      new Promise<Blob>((resolve, reject) => {
        const canvas = document.createElement("canvas");
        canvas.width = size.width;
        canvas.height = size.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new CompressFailure("decode"));
          return;
        }
        // JPEG has no transparency: paint white first so PNG cut-outs don't turn black.
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, size.width, size.height);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(image as CanvasImageSource, 0, 0, size.width, size.height);
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new CompressFailure("decode"))),
          "image/jpeg",
          quality,
        );
      }),
  };
}

/** 16 random bytes, base64url (22 characters): the unguessable part of an object name. */
export function randomObjectId(
  bytes: Uint8Array = crypto.getRandomValues(new Uint8Array(16)),
): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

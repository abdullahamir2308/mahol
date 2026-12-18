import { utf8 } from "./encoding.ts";

/**
 * Compares two secrets without leaking where they differ or how long the real one is: both are
 * hashed to 32 bytes first, then every byte is compared.
 */
export async function timingSafeEqual(provided: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", utf8(provided)),
    crypto.subtle.digest("SHA-256", utf8(expected)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

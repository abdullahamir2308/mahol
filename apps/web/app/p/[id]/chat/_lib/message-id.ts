/**
 * A fresh message id. The client chooses it (the database accepts it), which is what makes resending
 * after a dropped connection safe. `crypto.randomUUID` only exists in secure contexts (https, localhost),
 * so a phone testing against a LAN address falls back to `getRandomValues`.
 */
export interface CryptoLike {
  randomUUID?: () => string;
  getRandomValues: <T extends ArrayBufferView>(array: T) => T;
}

export function newMessageId(source: CryptoLike = globalThis.crypto): string {
  if (typeof source.randomUUID === "function") return source.randomUUID();
  const bytes = source.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // variant 10
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

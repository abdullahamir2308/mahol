/** Base64url helpers shared by Web Push (RFC 8291) and VAPID (RFC 8292). Runtime-agnostic: no Deno or Node APIs. */

export type Bytes = Uint8Array<ArrayBuffer>;

/** Encodes bytes as unpadded base64url (the form browsers use in PushSubscription.toJSON()). */
export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** Decodes base64url, also accepting the standard alphabet and padding. Throws on anything else. */
export function base64UrlDecode(input: string): Bytes {
  if (!/^[A-Za-z0-9_+/-]*={0,2}$/.test(input)) throw new Error("invalid base64url");
  const standard = input.replaceAll("-", "+").replaceAll("_", "/").replace(/=+$/, "");
  const binary = atob(standard + "=".repeat((4 - (standard.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function concatBytes(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function utf8(text: string): Bytes {
  return new TextEncoder().encode(text);
}

/**
 * The receiving end of Web Push, written independently of the code under test: ECDH + HKDF +
 * AES-128-GCM as a browser does on receipt (RFC 8291 section 3.4). Used by the unit tests and by the
 * insert-to-push pipeline test, where a fake push service decrypts what the notify function sent.
 */
import { expect } from "vitest";
import {
  base64UrlDecode,
  base64UrlEncode,
  concatBytes,
  utf8,
  type Bytes,
} from "../../../../supabase/functions/_shared/encoding.ts";

/** Builds a Web Crypto ECDH key pair from the raw private scalar and uncompressed public point. */
export async function ecdhPair(privateB64: string, publicB64: string): Promise<CryptoKeyPair> {
  const pub = base64UrlDecode(publicB64);
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: base64UrlEncode(pub.slice(1, 33)),
    y: base64UrlEncode(pub.slice(33, 65)),
  };
  const algorithm = { name: "ECDH", namedCurve: "P-256" } as const;
  return {
    publicKey: await crypto.subtle.importKey("jwk", jwk, algorithm, true, []),
    privateKey: await crypto.subtle.importKey("jwk", { ...jwk, d: privateB64 }, algorithm, true, [
      "deriveBits",
    ]),
  };
}

export async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8),
  );
}

/**
 * What a browser does on receipt (RFC 8291 section 3.4), written independently of the code under
 * test so a round trip proves the two ends agree.
 */
export async function decryptAsBrowser(
  body: Bytes,
  uaPrivate: string,
  uaPublic: string,
  uaSharedValue: string,
): Promise<string> {
  const salt = body.slice(0, 16);
  const recordSize = new DataView(body.buffer, body.byteOffset).getUint32(16);
  const idLength = body[20] as number;
  const asPublic = body.slice(21, 21 + idLength);
  const ciphertext = body.slice(21 + idLength);
  expect(recordSize).toBe(4096);

  const ua = await ecdhPair(uaPrivate, uaPublic);
  const asKey = await crypto.subtle.importKey(
    "raw",
    asPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const secret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, ua.privateKey, 256),
  );
  const ikm = await hkdf(
    base64UrlDecode(uaSharedValue),
    secret,
    concatBytes(utf8("WebPush: info\0"), base64UrlDecode(uaPublic), asPublic),
    32,
  );
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const record = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aes, ciphertext),
  );
  const end = record.lastIndexOf(2);
  return new TextDecoder().decode(record.slice(0, end));
}

export async function newSubscriber() {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const auth = base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));
  return { private: jwk.d as string, p256dh: base64UrlEncode(publicRaw), auth };
}

/**
 * Web Push from a server, with nothing but Web Crypto and fetch, so the same file runs in the
 * Supabase Edge runtime (Deno) and in Node (unit tests):
 *
 *  - RFC 8291 message encryption (aes128gcm content coding, one record).
 *  - RFC 8292 VAPID: an ES256 JWT in `Authorization: vapid t=<jwt>, k=<public key>`.
 *
 * Why not the `web-push` npm package: it relies on Node's createECDH/https stack, which has been
 * unreliable under Deno, and it would be a new dependency for ~150 lines of standard cryptography.
 * encryptPayload is checked against the RFC 8291 appendix A test vector (see the unit tests).
 */
import { base64UrlDecode, base64UrlEncode, concatBytes, utf8, type Bytes } from "./encoding.ts";
import { describeError } from "./log.ts";

const RECORD_SIZE = 4096;
const HEADER_LENGTH = 16 + 4 + 1 + 65; // salt, record size, key id length, sender public key
/** RFC 8030: push services accept at least 4096 bytes of body. 16 = GCM tag, 1 = padding delimiter. */
export const MAX_PLAINTEXT_BYTES = 4096 - HEADER_LENGTH - 16 - 1;
const VAPID_LIFETIME_SECONDS = 12 * 60 * 60; // RFC 8292 caps it at 24 h

export interface VapidKeys {
  /** `mailto:` or `https:` contact for the push service operators. */
  subject: string;
  /** Uncompressed P-256 point (65 bytes), base64url. Same value the browser gets as applicationServerKey. */
  publicKey: string;
  /** Raw P-256 private scalar (32 bytes), base64url. Never leaves the function's secrets. */
  privateKey: string;
}

export interface PushTarget {
  endpoint: string;
  /** The browser's public key (PushSubscription keys.p256dh), base64url. */
  p256dh: string;
  /** The browser's auth secret (PushSubscription keys.auth), base64url. */
  auth: string;
}

export interface SendOptions {
  /** Seconds the push service may hold the message while the device is offline. */
  ttl?: number;
  urgency?: "very-low" | "low" | "normal" | "high";
  /** Per-request timeout. */
  timeoutMs?: number;
}

export interface SendDeps {
  fetch?: typeof fetch;
  now?: () => number;
}

/**
 * What the push service said.
 *  ok       2xx: accepted for delivery.
 *  gone     404/410, or keys we can never encrypt to: the subscription is dead, delete it. This is the
 *           only outcome that justifies deleting a subscription.
 *  rejected other 3xx/4xx (payload refused, bad request): retrying the same request will not help.
 *  retry    401/403 (the push service refused OUR VAPID credentials: a configuration problem that says
 *           nothing about the device, see isCredentialRejection), 429, 5xx, 408, network error or timeout:
 *           try again later.
 */
export type PushOutcome =
  | { kind: "ok"; status: number }
  | { kind: "gone"; status: number | null; reason: string }
  | { kind: "rejected"; status: number; reason: string }
  | { kind: "retry"; status: number | null; reason: string };

export interface EncryptOverrides {
  /** Fixed salt, for the RFC test vector. */
  salt?: Uint8Array;
  /** Fixed sender key pair, for the RFC test vector. */
  senderKeys?: CryptoKeyPair;
}

async function hkdf(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", ikm as Bytes, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: salt as Bytes, info: info as Bytes },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

/** Encrypts `plaintext` for one subscription and returns the complete request body (RFC 8188 header + record). */
export async function encryptPayload(
  plaintext: Uint8Array,
  subscriber: { p256dh: string; auth: string },
  overrides: EncryptOverrides = {},
): Promise<Bytes> {
  if (plaintext.length > MAX_PLAINTEXT_BYTES) throw new Error("payload_too_large");
  const uaPublic = base64UrlDecode(subscriber.p256dh);
  const authSecret = base64UrlDecode(subscriber.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error("invalid_p256dh");
  if (authSecret.length !== 16) throw new Error("invalid_auth");

  const salt = overrides.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const sender =
    overrides.senderKeys ??
    (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]));
  const senderPublic = new Uint8Array(await crypto.subtle.exportKey("raw", sender.publicKey));
  const uaKey = await crypto.subtle.importKey(
    "raw",
    uaPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, sender.privateKey, 256),
  );

  const ikm = await hkdf(
    authSecret,
    shared,
    concatBytes(utf8("WebPush: info\0"), uaPublic, senderPublic),
    32,
  );
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);

  // 0x02 marks the last (here: only) record.
  const record = concatBytes(plaintext, new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, record),
  );

  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = senderPublic.length;
  return concatBytes(header, senderPublic, ciphertext);
}

async function importVapidSigningKey(vapid: VapidKeys): Promise<CryptoKey> {
  const publicBytes = base64UrlDecode(vapid.publicKey);
  const privateBytes = base64UrlDecode(vapid.privateKey);
  if (publicBytes.length !== 65 || publicBytes[0] !== 4)
    throw new Error("invalid_vapid_public_key");
  if (privateBytes.length !== 32) throw new Error("invalid_vapid_private_key");
  return crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: base64UrlEncode(publicBytes.slice(1, 33)),
      y: base64UrlEncode(publicBytes.slice(33, 65)),
      d: base64UrlEncode(privateBytes),
      ext: true,
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
}

/** The `Authorization` header value for a push to `endpoint` (RFC 8292 section 4, `vapid` scheme). */
export async function vapidAuthorization(
  endpoint: string,
  vapid: VapidKeys,
  nowMs: number = Date.now(),
): Promise<string> {
  const key = await importVapidSigningKey(vapid);
  const header = base64UrlEncode(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = base64UrlEncode(
    utf8(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(nowMs / 1000) + VAPID_LIFETIME_SECONDS,
        sub: vapid.subject,
      }),
    ),
  );
  const signingInput = `${header}.${claims}`;
  // Web Crypto returns the raw r||s form JWS wants (not DER).
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(signingInput)),
  );
  return `vapid t=${signingInput}.${base64UrlEncode(signature)}, k=${vapid.publicKey}`;
}

export function classifyStatus(status: number): PushOutcome {
  if (status >= 200 && status < 300) return { kind: "ok", status };
  if (status === 404 || status === 410) return { kind: "gone", status, reason: `http_${status}` };
  // 401/403 after a VAPID rotation or a wrong key pair hit every device alike. Retrying (then dead
  // after 5 attempts) keeps the subscriptions, so fixing the keys needs no re-subscribe.
  if (status === 401 || status === 403 || status === 408 || status === 429 || status >= 500) {
    return { kind: "retry", status, reason: `http_${status}` };
  }
  return { kind: "rejected", status, reason: `http_${status}` };
}

/** True when the push service refused our VAPID credentials (401/403): fix configuration, not the device. */
export function isCredentialRejection(outcome: PushOutcome): boolean {
  return outcome.kind === "retry" && (outcome.status === 401 || outcome.status === 403);
}

/** Encrypts and POSTs one message. Never throws: every failure is an outcome. */
export async function sendWebPush(
  target: PushTarget,
  payload: string,
  vapid: VapidKeys,
  options: SendOptions = {},
  deps: SendDeps = {},
): Promise<PushOutcome> {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;

  let body: Bytes;
  try {
    body = await encryptPayload(utf8(payload), target);
  } catch (error) {
    const reason = error instanceof Error ? error.message : describeError(error);
    // A subscription whose keys cannot be used will never work; an oversized payload is our bug.
    if (reason === "payload_too_large") return { kind: "rejected", status: 413, reason };
    return { kind: "gone", status: null, reason: `bad_subscription_keys:${reason}` };
  }

  try {
    const authorization = await vapidAuthorization(target.endpoint, vapid, now());
    const response = await doFetch(target.endpoint, {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(options.ttl ?? 86_400),
        Urgency: options.urgency ?? "normal",
      },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
    await response.body?.cancel();
    return classifyStatus(response.status);
  } catch (error) {
    return { kind: "retry", status: null, reason: describeError(error) };
  }
}

/**
 * Null when the VAPID configuration is usable, else the first problem found (never echoes a key).
 * Besides the shape of each value, it signs once with the private key and verifies with the public
 * key, so a private key from one pair and a public key from another is caught here instead of as
 * 401/403 from every push service.
 */
export async function vapidConfigProblem(vapid: Partial<VapidKeys>): Promise<string | null> {
  if (!vapid.subject || !/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s/]+)/.test(vapid.subject)) {
    return "VAPID_SUBJECT must be a mailto: address or an https: URL";
  }
  try {
    const publicBytes = base64UrlDecode(vapid.publicKey ?? "");
    if (publicBytes.length !== 65 || publicBytes[0] !== 4) {
      return "VAPID_PUBLIC_KEY must be an uncompressed P-256 point (65 bytes, base64url)";
    }
  } catch {
    return "VAPID_PUBLIC_KEY is not base64url";
  }
  try {
    if (base64UrlDecode(vapid.privateKey ?? "").length !== 32) {
      return "VAPID_PRIVATE_KEY must be 32 bytes, base64url";
    }
  } catch {
    return "VAPID_PRIVATE_KEY is not base64url";
  }

  try {
    const signing = await importVapidSigningKey(vapid as VapidKeys);
    const verifying = await crypto.subtle.importKey(
      "raw",
      base64UrlDecode(vapid.publicKey ?? ""),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const message = utf8("vapid-key-pair-check");
    const algorithm = { name: "ECDSA", hash: "SHA-256" };
    const signature = await crypto.subtle.sign(algorithm, signing, message);
    if (!(await crypto.subtle.verify(algorithm, verifying, signature, message))) {
      return "VAPID_PRIVATE_KEY does not belong to VAPID_PUBLIC_KEY (they must be one generated pair)";
    }
  } catch {
    return "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not a usable P-256 key pair";
  }
  return null;
}

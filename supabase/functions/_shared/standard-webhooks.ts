/**
 * Verifies a Standard Webhooks request (https://www.standardwebhooks.com), the scheme Supabase Auth
 * signs its HTTP hooks with. Web Crypto only, so it runs in Deno and in Node unit tests.
 *
 *   webhook-id         unique per message; the same id on a retry
 *   webhook-timestamp  seconds since the epoch
 *   webhook-signature  space-separated `v1,<base64 HMAC-SHA256 of "id.timestamp.body">`
 *   secret             `v1,whsec_<base64 key>`, as Supabase shows it
 */
import { base64UrlDecode, base64UrlEncode, utf8, type Bytes } from "./encoding.ts";
import { timingSafeEqual } from "./timing-safe.ts";

/** How far the timestamp may be from our clock, either way (the specification's own value). */
export const TOLERANCE_SECONDS = 5 * 60;
/** Key sizes the specification allows. */
const MIN_KEY_BYTES = 24;
const MAX_KEY_BYTES = 64;
/** More candidates than any real sender uses; bounds the work an unsigned caller can cause. */
const MAX_SIGNATURES = 5;

/** The HMAC key of a `v1,whsec_<base64>` secret, or null when it is missing or malformed. */
export function parseWebhookSecret(secret: string | undefined): Bytes | null {
  const match = /^(?:v1,)?whsec_([A-Za-z0-9+/]+={0,2})$/.exec((secret ?? "").trim());
  if (!match?.[1]) return null;
  try {
    const key = base64UrlDecode(match[1]);
    return key.length >= MIN_KEY_BYTES && key.length <= MAX_KEY_BYTES ? key : null;
  } catch {
    return null;
  }
}

export async function signWebhook(
  key: Bytes,
  id: string,
  timestamp: string,
  body: string,
): Promise<string> {
  const hmac = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const mac = await crypto.subtle.sign("HMAC", hmac, utf8(`${id}.${timestamp}.${body}`));
  return base64UrlEncode(new Uint8Array(mac));
}

export type WebhookCheck =
  | { ok: true; id: string }
  | { ok: false; reason: "missing_headers" | "stale" | "bad_signature" };

export async function verifyWebhook(args: {
  key: Bytes;
  headers: Pick<Headers, "get">;
  /** The raw request body, exactly as received. */
  body: string;
  now?: number;
}): Promise<WebhookCheck> {
  const id = args.headers.get("webhook-id") ?? "";
  const timestamp = args.headers.get("webhook-timestamp") ?? "";
  const signatures = args.headers.get("webhook-signature") ?? "";
  if (!id || id.length > 200 || !/^\d{1,12}$/.test(timestamp) || !signatures) {
    return { ok: false, reason: "missing_headers" };
  }
  const age = Math.abs((args.now ?? Date.now()) / 1000 - Number(timestamp));
  if (age > TOLERANCE_SECONDS) return { ok: false, reason: "stale" };

  const expected = await signWebhook(args.key, id, timestamp, args.body);
  let valid = false;
  for (const candidate of signatures.split(" ").slice(0, MAX_SIGNATURES)) {
    if (!candidate.startsWith("v1,")) continue;
    // Same alphabet on both sides, so only the characters are compared (in constant time).
    const presented = candidate
      .slice(3)
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    if (await timingSafeEqual(presented, expected)) valid = true;
  }
  return valid ? { ok: true, id } : { ok: false, reason: "bad_signature" };
}

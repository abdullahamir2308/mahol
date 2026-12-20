// PII scrubbing shared by the logger, Sentry and analytics (docs/ops.md §9.2, docs/00-overview.md §13).
// Rule: no phone numbers, emails, names, free text or credentials leave the app towards a third party
// or a log line. Pure functions, no Node APIs: safe in the browser, Node and Edge runtimes.

export const REDACTED = "[redacted]";
export const EMAIL_PLACEHOLDER = "[email]";
export const PHONE_PLACEHOLDER = "[phone]";

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

// A run of digits that may be separated by spaces, dots, hyphens or brackets, optionally starting
// with "+". Whether it is a phone number is decided by the digit count in `replacePhones`, so that
// ids, dates and short numbers survive. The look-behind keeps UUID segments and decimals intact.
const PHONE_CANDIDATE = /(?<![\w.+-])\(?\+?\d[\d ().-]{6,20}\d(?![\w-])/g;
const MIN_PHONE_DIGITS = 10; // Pakistani mobiles are 11 digits locally (03xx) and 12 with 92
const MAX_PHONE_DIGITS = 15; // E.164 maximum

/** Object keys whose values are never logged or sent, whatever they contain. */
const SENSITIVE_KEY =
  /phone|mobile|msisdn|whatsapp|e[-_]?mail|otp|passcode|password|passwd|secret|token|authorization|cookie|api[-_]?key|session[-_]?id|first[-_]?name|last[-_]?name|full[-_]?name|display[-_]?name|date[-_]?of[-_]?birth|birth|dob|^address$|street/i;

/** Headers that identify the client network location. */
const NETWORK_KEY = /^(x-forwarded-for|x-real-ip|forwarded|true-client-ip|cf-connecting-ip)$/i;

const MAX_DEPTH = 8;

// Family share links (W2.5): the token in /share/<token> IS the credential, so it never reaches a log,
// Sentry or analytics. Mapped to the route pattern, like Next.js names the route.
const SHARE_TOKEN_PATH = /(\/share\/)[^/?#\s]+/g;

/** `/share/<token>` -> `/share/[token]` anywhere in a path or URL. */
export function scrubSharePath(text: string): string {
  return text.replace(SHARE_TOKEN_PATH, "$1[token]");
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key) || NETWORK_KEY.test(key);
}

function replacePhones(text: string): string {
  return text.replace(PHONE_CANDIDATE, (candidate) => {
    const digits = candidate.replace(/\D/g, "").length;
    return digits >= MIN_PHONE_DIGITS && digits <= MAX_PHONE_DIGITS ? PHONE_PLACEHOLDER : candidate;
  });
}

/** True when the text contains an email address or a phone number. */
export function containsPii(text: string): boolean {
  if (new RegExp(EMAIL.source).test(text)) return true;
  return replacePhones(text) !== text;
}

/** Replaces emails and phone numbers inside free text. */
export function scrubString(text: string): string {
  return replacePhones(scrubSharePath(text).replace(EMAIL, EMAIL_PLACEHOLDER));
}

/**
 * Scrubs a URL: sensitive query parameters are redacted, and emails or phone numbers in the path
 * or the remaining values are replaced. Relative URLs work too. Never throws.
 */
export function scrubUrl(input: string): string {
  const pathEnd = input.indexOf("?") === -1 ? input.length : input.indexOf("?");
  const url = scrubSharePath(input.slice(0, pathEnd)) + input.slice(pathEnd);
  const queryStart = url.indexOf("?");
  if (queryStart === -1) return scrubString(url);

  const hashStart = url.indexOf("#", queryStart);
  const base = url.slice(0, queryStart);
  const query = url.slice(queryStart + 1, hashStart === -1 ? undefined : hashStart);
  const hash = hashStart === -1 ? "" : url.slice(hashStart);

  const scrubbedQuery = query
    .split("&")
    .map((pair) => {
      const equals = pair.indexOf("=");
      if (equals === -1) return scrubString(pair);
      const key = pair.slice(0, equals);
      let decodedKey = key;
      try {
        decodedKey = decodeURIComponent(key);
      } catch {
        // Keep the raw key: it is only used for matching.
      }
      if (isSensitiveKey(decodedKey)) return `${key}=${encodeURIComponent(REDACTED)}`;
      return `${key}=${scrubString(pair.slice(equals + 1))}`;
    })
    .join("&");

  return `${scrubString(base)}?${scrubbedQuery}${scrubString(hash)}`;
}

function scrubError(error: Error, depth: number): Record<string, unknown> {
  return {
    name: error.name,
    message: scrubString(error.message),
    stack: error.stack === undefined ? undefined : scrubString(error.stack),
    cause: error.cause === undefined ? undefined : scrubValue(error.cause, depth + 1),
  };
}

/**
 * Deep copy of `value` that is safe to log or send: sensitive keys are redacted, strings are
 * scrubbed, errors become plain objects, and anything deeper than eight levels is cut off.
 */
export function scrubValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return scrubString(value);
  if (typeof value === "bigint") return value.toString(); // JSON.stringify cannot serialise bigint
  if (value === null || typeof value !== "object") {
    return typeof value === "function" || typeof value === "symbol" ? undefined : value;
  }
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (value instanceof Error) return scrubError(value, depth);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1));

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = isSensitiveKey(key) ? REDACTED : scrubValue(entry, depth + 1);
  }
  return result;
}

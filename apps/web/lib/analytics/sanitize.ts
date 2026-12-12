// Runtime half of the "PII-free properties" rule. The types in ./events.ts catch most mistakes at
// compile time; this catches the rest (casts, `any`, data that arrives as JSON).
//
// A property survives only if ALL of these hold:
//   1. its name is on the allow-list of that event,
//   2. its value is a boolean, a finite number, or a short token-like string (letters, digits,
//      `_ - . :`, at most 64 characters): ids, slugs and enum values, never sentences or names with
//      spaces, and never anything that looks like an email or phone number.
import { containsPii, isSensitiveKey } from "../log/pii";
import { ALLOWED_PROPERTIES, isEventName } from "./events";

export type SafeValue = string | number | boolean;
export type SafeProperties = Record<string, SafeValue>;

const MAX_STRING_LENGTH = 64;
const TOKEN_LIKE = /^[A-Za-z0-9_.:-]+$/;

export type SanitizeResult = {
  properties: SafeProperties;
  /** Names of properties that were removed (names only, never values). */
  dropped: string[];
};

function isSafeValue(value: unknown): value is SafeValue {
  if (typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "string") return false;
  return value.length <= MAX_STRING_LENGTH && TOKEN_LIKE.test(value) && !containsPii(value);
}

/**
 * A distinct id must be the Supabase user id (a UUID) or another opaque token. Anything that looks
 * like a phone number, an email or a sentence is refused, so PII cannot become the identity.
 */
export function isSafeDistinctId(value: unknown): value is string {
  return typeof value === "string" && isSafeValue(value);
}

export function sanitizeProperties(event: string, props: unknown): SanitizeResult {
  const properties: SafeProperties = {};
  const dropped: string[] = [];
  if (props === undefined || props === null) return { properties, dropped };
  if (typeof props !== "object" || Array.isArray(props)) return { properties, dropped: ["*"] };

  const allowed: readonly string[] = isEventName(event) ? ALLOWED_PROPERTIES[event] : [];
  for (const [key, value] of Object.entries(props)) {
    if (allowed.includes(key) && !isSensitiveKey(key) && isSafeValue(value)) {
      properties[key] = value;
    } else {
      dropped.push(key);
    }
  }
  return { properties, dropped };
}

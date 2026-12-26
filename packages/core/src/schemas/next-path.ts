/**
 * Return-URL handling for sign-in and onboarding (`/sign-in?next=/p/<id>`).
 * Only same-origin relative paths are accepted, so `next` can never become an open redirect.
 */

/** Where people go after sign-in/onboarding when there is no (valid) `next`. */
export const DEFAULT_NEXT_PATH = "/discover";

const MAX_LENGTH = 2048;
const BASE = "https://mahol.invalid";
// Control characters, including tab/CR/LF that browsers strip from URLs.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
/**
 * Auth pages themselves are never a destination (prevents redirect loops). That includes the terms
 * screen and the account-status screen (Phase 2.5): they carry their own `next` and unwrap to it.
 */
const AUTH_PATHS = /^\/(?:sign-in|onboarding|consent|account-status|auth)(?:[/?#]|$)/;

/**
 * Returns `input` if it is a safe relative path ("/p/123?ref=wa#top"), otherwise `fallback`.
 * Rejects absolute URLs, protocol-relative ("//evil.com"), backslash tricks ("/\\evil.com"),
 * control characters, over-long values and the auth pages.
 */
export function safeNextPath(input: unknown, fallback: string = DEFAULT_NEXT_PATH): string {
  return sanitise(input, fallback, 0);
}

/** An auth page carrying its own `next` ("/onboarding?next=/p/1") unwraps to that inner path. */
function sanitise(input: unknown, fallback: string, depth: number): string {
  if (typeof input !== "string") return fallback;
  if (input.length === 0 || input.length > MAX_LENGTH) return fallback;
  if (!input.startsWith("/") || input.startsWith("//")) return fallback;
  if (input.includes("\\") || CONTROL.test(input)) return fallback;

  let url: URL;
  try {
    url = new URL(input, BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== BASE) return fallback;

  const path = `${url.pathname}${url.search}${url.hash}`;
  if (path.startsWith("//")) return fallback;
  if (AUTH_PATHS.test(path)) {
    const inner = url.searchParams.get("next");
    return inner && depth < 3 ? sanitise(inner, fallback, depth + 1) : fallback;
  }
  return path;
}

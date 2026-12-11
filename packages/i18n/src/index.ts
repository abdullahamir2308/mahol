/**
 * Locale helpers shared by the web app, the UI package and tests.
 * Pure TypeScript, no framework imports, safe on server and client.
 * The catalogs themselves live in ../messages/{en,ur}.json (see ./messages.ts for loaders).
 */

export const locales = ["en", "ur"] as const;
export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = "en";

/** Cookie that stores the user's chosen language (set by the language switcher). */
export const LOCALE_COOKIE = "NEXT_LOCALE";
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Design §2.6: dates in Asia/Karachi, currency PKR with no decimals. */
export const TIME_ZONE = "Asia/Karachi";
export const CURRENCY = "PKR";

export type Direction = "ltr" | "rtl";

const RTL_LOCALES: ReadonlySet<Locale> = new Set<Locale>(["ur"]);

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}

export function dirOf(locale: Locale): Direction {
  return RTL_LOCALES.has(locale) ? "rtl" : "ltr";
}

/** Picks the locale to use for a request: valid cookie > Accept-Language (q-weighted) > default. */
export function resolveLocale(input: {
  cookie?: string | null;
  acceptLanguage?: string | null;
}): Locale {
  if (isLocale(input.cookie)) return input.cookie;
  const header = input.acceptLanguage;
  if (!header) return defaultLocale;

  const ranked = header
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      const weight = q ? Number.parseFloat(q.slice(2)) : 1;
      return { primary: tag.trim().toLowerCase().split("-")[0] ?? "", weight, index };
    })
    .filter((entry) => entry.primary && Number.isFinite(entry.weight) && entry.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index);

  for (const entry of ranked) {
    if (isLocale(entry.primary)) return entry.primary;
  }
  return defaultLocale;
}

/** Narrows a catalog to the given top-level namespaces (keeps the RSC payload small for client providers). */
export function pickMessages<T extends Record<string, unknown>, K extends keyof T>(
  messages: T,
  namespaces: readonly K[],
): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const ns of namespaces) out[ns] = messages[ns];
  return out;
}

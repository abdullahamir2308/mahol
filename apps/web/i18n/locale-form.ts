import { isLocale, LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE, type Locale } from "@mahol/i18n";

/** Reads and validates the `locale` field of the language switcher form. Returns null for anything else. */
export function parseLocaleForm(formData: FormData): Locale | null {
  const value = formData.get("locale");
  return isLocale(value) ? value : null;
}

/** Cookie options for the language choice: a year, whole site, sent on same-site navigations. */
export const localeCookie = (value: Locale) =>
  ({
    name: LOCALE_COOKIE,
    value,
    path: "/",
    maxAge: LOCALE_COOKIE_MAX_AGE,
    sameSite: "lax",
  }) as const;

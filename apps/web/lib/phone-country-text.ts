import type { PhoneCountry } from "@mahol/core";

/** The parts of an `auth` translator this needs (keys are built at runtime from the database). */
export interface AuthTextSource {
  (key: string): string;
  has(key: string): boolean;
}

export interface PhoneCountryText {
  /** Country name for the picker; the ISO code when the catalog has no entry. */
  name: string;
  /** Hint under the phone field. */
  hint: string;
  /** Message for an invalid number. */
  invalid: string;
}

/**
 * Catalog strings for a country (`auth.countries.<nameKey>.{name,hint,invalid}`). A country enabled
 * in the database before its strings ship falls back to the generic hint and error.
 */
export function phoneCountryText(t: AuthTextSource, country: PhoneCountry): PhoneCountryText {
  const key = (part: string) => `countries.${country.nameKey}.${part}`;
  const pick = (part: string, fallback: () => string) =>
    t.has(key(part)) ? t(key(part)) : fallback();
  return {
    name: pick("name", () => country.isoCode),
    hint: pick("hint", () => t("signIn.phoneHint")),
    invalid: pick("invalid", () => t("errors.invalid_phone")),
  };
}

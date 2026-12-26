/**
 * Zod-free helpers for sign-in input. Client components import these (not the zod schemas), so a page that
 * only checks a phone number or a code does not ship zod (about 27 KB gzipped) to the browser. The zod
 * schemas in ./phone and ./otp are built from the same functions and patterns: one definition.
 *
 * Which countries may sign in is configuration: `public.allowed_phone_countries` in the database, read
 * through `list_phone_countries()`. The database (Auth hooks) is the real gate.
 */

export interface PhoneCountry {
  /** ISO 3166-1 alpha-2, e.g. "PK". */
  isoCode: string;
  /** E.164 calling code, digits only, e.g. "92". */
  callingCode: string;
  /** Catalog key: auth.countries.<nameKey> in packages/i18n. */
  nameKey: string;
  /** Anchored regex for the national number (no trunk 0). Null = any digits up to the max. */
  nationalPattern: string | null;
  /** Longest national number accepted. */
  nationalMaxDigits: number;
}

/** Pakistan, the launch country. Also the fallback when the list can't be loaded. */
export const PAKISTAN_PHONE_COUNTRY: PhoneCountry = {
  isoCode: "PK",
  callingCode: "92",
  nameKey: "pk",
  nationalPattern: "^3[0-9]{9}$",
  nationalMaxDigits: 10,
};

/** Same as the database seed (Pakistan only). Use the live list from the database when you can. */
export const DEFAULT_PHONE_COUNTRIES: readonly PhoneCountry[] = [PAKISTAN_PHONE_COUNTRY];

const E164 = /^\+[1-9]\d{7,14}$/;

/** "+92" */
export function dialCode(country: PhoneCountry): string {
  return `+${country.callingCode}`;
}

export function nationalMatcher(country: PhoneCountry): (national: string) => boolean {
  let pattern: RegExp | null = null;
  if (country.nationalPattern) {
    try {
      pattern = new RegExp(country.nationalPattern);
    } catch {
      // A pattern JavaScript can't compile: check the length here and let the server decide.
      pattern = null;
    }
  }
  return (national) =>
    /^\d+$/.test(national) &&
    national.length >= 4 &&
    national.length <= country.nationalMaxDigits &&
    (pattern ? pattern.test(national) : true);
}

/** True when `national` (digits, no country code, no trunk 0) is a valid number for the country. */
export function isValidNationalNumber(country: PhoneCountry, national: string): boolean {
  return nationalMatcher(country)(national);
}

/** The enabled country a full E.164 number belongs to, if any. */
export function findPhoneCountry(
  e164: string,
  countries: readonly PhoneCountry[] = DEFAULT_PHONE_COUNTRIES,
): PhoneCountry | undefined {
  if (!E164.test(e164)) return undefined;
  const digits = e164.slice(1);
  return countries.find(
    (c) =>
      digits.startsWith(c.callingCode) &&
      isValidNationalNumber(c, digits.slice(c.callingCode.length)),
  );
}

/** ("3001234567", Pakistan) -> "+923001234567". Validate with nationalPhoneSchemaFor first. */
export function nationalToE164(country: PhoneCountry, national: string): string {
  return `${dialCode(country)}${national}`;
}

/**
 * "+923001234567" -> "+92 300 1234567" for display (always render inside dir="ltr"). Numbers that
 * match none of `countries` are returned unchanged.
 */
export function formatPhone(
  e164: string,
  countries: readonly PhoneCountry[] = DEFAULT_PHONE_COUNTRIES,
): string {
  const country = findPhoneCountry(e164, countries);
  if (!country) return e164;
  const national = e164.slice(1 + country.callingCode.length);
  return `${dialCode(country)} ${national.slice(0, 3)} ${national.slice(3)}`;
}

/** Length of the SMS code (Supabase Auth default, also used by Twilio Verify). */
export const OTP_LENGTH = 6;

/** The one-time code a user types: exactly six ASCII digits. */
export const OTP_PATTERN = /^\d{6}$/;

/**
 * Length of a code by e-mail. Longer than by SMS, because Supabase Auth doesn't count wrong tries per code
 * (docs/DECISIONS.md, "E-mail codes have eight digits"). Also in Auth's settings and the send-email function.
 */
export const EMAIL_OTP_LENGTH = 8;

/** Exactly `length` ASCII digits. */
export const isOtpCode = (value: string, length: number = OTP_LENGTH): boolean =>
  value.length === length && /^\d+$/.test(value);

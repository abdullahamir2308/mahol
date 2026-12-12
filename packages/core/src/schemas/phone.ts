import { z } from "zod";

/**
 * Phone numbers for sign-in (docs/design.md S2). Which countries may sign in is configuration:
 * `public.allowed_phone_countries` in the database, read through `list_phone_countries()`. The
 * database (Auth hooks) is the real gate; these schemas give the same answer in the browser.
 * Error messages are stable codes; the web app maps them to catalog strings.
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

function nationalMatcher(country: PhoneCountry): (national: string) => boolean {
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

/** National part as typed in the PhoneInput for one country, e.g. "3001234567" for Pakistan. */
export function nationalPhoneSchemaFor(country: PhoneCountry) {
  const matches = nationalMatcher(country);
  return z.string({ error: "invalid_phone" }).refine(matches, { error: "invalid_phone" });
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

/** Full E.164 number from one of `countries`, e.g. "+923001234567". What Supabase Auth receives. */
export function phoneSchemaFor(countries: readonly PhoneCountry[]) {
  return z
    .string({ error: "invalid_phone" })
    .trim()
    .refine((value) => findPhoneCountry(value, countries) !== undefined, {
      error: "invalid_phone",
    });
}

/** National number for the default list (Pakistan mobiles: "3001234567"). */
export const nationalPhoneSchema = nationalPhoneSchemaFor(PAKISTAN_PHONE_COUNTRY);

/** E.164 number for the default list (Pakistan mobiles: "+923001234567"). */
export const phoneSchema = phoneSchemaFor(DEFAULT_PHONE_COUNTRIES);

export type Phone = z.infer<typeof phoneSchema>;

/** ("3001234567", Pakistan) -> "+923001234567". Validate with nationalPhoneSchemaFor first. */
export function nationalToE164(country: PhoneCountry, national: string): Phone {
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

/** One row of `list_phone_countries()` (snake_case, as the database returns it). */
const phoneCountryRowSchema = z
  .object({
    iso_code: z.string().regex(/^[A-Z]{2}$/),
    calling_code: z.string().regex(/^[1-9]\d{0,2}$/),
    name_key: z.string().regex(/^[a-z][a-z0-9_]{1,31}$/),
    national_pattern: z.string().min(1).nullable(),
    national_max_digits: z.number().int().min(4).max(14),
  })
  .transform((row): PhoneCountry => ({
    isoCode: row.iso_code,
    callingCode: row.calling_code,
    nameKey: row.name_key,
    nationalPattern: row.national_pattern,
    nationalMaxDigits: row.national_max_digits,
  }));

/**
 * Turns `list_phone_countries()` rows into PhoneCountry values, keeping order and dropping rows
 * that don't look right (and duplicate ISO codes). Never throws; may return an empty list.
 */
export function parsePhoneCountries(rows: unknown): PhoneCountry[] {
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  const out: PhoneCountry[] = [];
  for (const row of rows) {
    const parsed = phoneCountryRowSchema.safeParse(row);
    if (!parsed.success || seen.has(parsed.data.isoCode)) continue;
    seen.add(parsed.data.isoCode);
    out.push(parsed.data);
  }
  return out;
}

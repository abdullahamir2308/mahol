import { z } from "zod";
import {
  DEFAULT_PHONE_COUNTRIES,
  PAKISTAN_PHONE_COUNTRY,
  findPhoneCountry,
  nationalMatcher,
  type PhoneCountry,
} from "./plain";

/**
 * Phone numbers for sign-in (docs/design.md S2). Which countries may sign in is configuration:
 * `public.allowed_phone_countries` in the database, read through `list_phone_countries()`. The
 * database (Auth hooks) is the real gate; these schemas give the same answer in the browser.
 * Error messages are stable codes; the web app maps them to catalog strings.
 *
 * The zod-free parts (PhoneCountry, findPhoneCountry, nationalToE164, formatPhone, ...) live in ./plain so
 * client components can use them without shipping zod; they are exported from the package as before.
 */

/** National part as typed in the PhoneInput for one country, e.g. "3001234567" for Pakistan. */
export function nationalPhoneSchemaFor(country: PhoneCountry) {
  const matches = nationalMatcher(country);
  return z.string({ error: "invalid_phone" }).refine(matches, { error: "invalid_phone" });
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

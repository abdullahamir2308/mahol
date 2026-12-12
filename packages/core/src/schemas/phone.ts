import { z } from "zod";

/**
 * Phone numbers for sign-in (docs/design.md S2). Pakistan only at launch: mobile numbers are
 * "+92" followed by 10 digits starting with 3 (300, 321, 345, ...).
 * Error messages are stable codes; the web app maps them to `auth.errors.<code>` in the catalogs.
 */
export const PK_DIAL_CODE = "+92";

/** National part as typed in the PhoneInput (no country code, no trunk 0), e.g. "3001234567". */
export const nationalPhoneSchema = z
  .string({ error: "invalid_phone" })
  .regex(/^3\d{9}$/, { error: "invalid_phone" });

/** Full E.164 Pakistani mobile number, e.g. "+923001234567". This is what Supabase Auth receives. */
export const phoneSchema = z
  .string({ error: "invalid_phone" })
  .trim()
  .regex(/^\+923\d{9}$/, { error: "invalid_phone" });

export type Phone = z.infer<typeof phoneSchema>;

/** "3001234567" -> "+923001234567". Validate with nationalPhoneSchema first. */
export function pkNationalToE164(national: string): Phone {
  return `${PK_DIAL_CODE}${national}`;
}

/** "+923001234567" -> "+92 300 1234567" for display (always render inside dir="ltr"). */
export function formatPkPhone(e164: string): string {
  const match = /^\+92(\d{3})(\d{7})$/.exec(e164);
  return match ? `${PK_DIAL_CODE} ${match[1]} ${match[2]}` : e164;
}

/**
 * Zod-free helpers for sign-in input. Client components import these (not the zod schemas), so a page that
 * only needs to check a phone number or a code does not ship zod (about 27 KB gzipped) to the browser.
 * The zod schemas in ./phone and ./otp are built from the same patterns, so there is one definition.
 */

/** Pakistan only at launch (docs/00-overview.md §1). */
export const PK_DIAL_CODE = "+92";

/** National part as typed in the PhoneInput (no country code, no trunk 0): "3" then 9 digits. */
export const NATIONAL_PHONE_PATTERN = /^3\d{9}$/;

/** Full E.164 Pakistani mobile number. */
export const E164_PHONE_PATTERN = /^\+923\d{9}$/;

/** Length of the SMS code (Supabase Auth default, also used by Twilio Verify). */
export const OTP_LENGTH = 6;

/** The one-time code a user types: exactly six ASCII digits. */
export const OTP_PATTERN = /^\d{6}$/;

export const isNationalPhone = (value: string): boolean => NATIONAL_PHONE_PATTERN.test(value);

export const isOtpCode = (value: string): boolean => OTP_PATTERN.test(value);

/** "3001234567" -> "+923001234567". Check with isNationalPhone first. */
export function pkNationalToE164(national: string): `+92${string}` {
  return `${PK_DIAL_CODE}${national}`;
}

/** "+923001234567" -> "+92 300 1234567" for display (always render inside dir="ltr"). */
export function formatPkPhone(e164: string): string {
  const match = /^\+92(\d{3})(\d{7})$/.exec(e164);
  return match ? `${PK_DIAL_CODE} ${match[1]} ${match[2]}` : e164;
}

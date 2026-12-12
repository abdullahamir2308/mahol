/** Phone helpers for PhoneInput. Pakistan (+92) is the default country. */

export const PK_COUNTRY_CODE = "+92";

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩"; // U+0660..0669 (Arabic keyboards)
const EXTENDED_ARABIC_INDIC = "۰۱۲۳۴۵۶۷۸۹"; // U+06F0..06F9 (Urdu keyboards)

/** Converts Arabic-Indic and Urdu digits to ASCII so Urdu keyboards work. */
export function toAsciiDigits(input: string): string {
  return input.replace(/[٠-٩۰-۹]/g, (ch) => {
    const a = ARABIC_INDIC.indexOf(ch);
    return String(a >= 0 ? a : EXTENDED_ARABIC_INDIC.indexOf(ch));
  });
}

/**
 * Normalises whatever a user types or pastes into the national number (no country code, no trunk 0):
 * "0300 1234567", "+92 300 1234567", "0092-300-1234567" and "۰۳۰۰۱۲۳۴۵۶۷" all become "3001234567".
 */
export function normalizeNationalNumber(
  input: string,
  countryCode: string = PK_COUNTRY_CODE,
  maxLength = 10,
): string {
  let digits = toAsciiDigits(input).replace(/\D/g, "");
  const cc = countryCode.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  // Only strip a typed country code when what is left is long enough to be a full number.
  if (cc && digits.startsWith(cc) && digits.length > maxLength) digits = digits.slice(cc.length);
  if (digits.startsWith("0")) digits = digits.slice(1);
  return digits.slice(0, maxLength);
}

/** E.164 form, e.g. "+923001234567". */
export function toE164(national: string, countryCode: string = PK_COUNTRY_CODE): string {
  return `${countryCode}${normalizeNationalNumber(national, countryCode)}`;
}

/** Pakistani mobile numbers are 10 digits starting with 3 (e.g. 300, 321, 345). */
export function isValidPkMobile(national: string): boolean {
  return /^3\d{9}$/.test(national);
}

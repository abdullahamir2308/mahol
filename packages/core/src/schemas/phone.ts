import { z } from "zod";
import { E164_PHONE_PATTERN, NATIONAL_PHONE_PATTERN } from "./plain";

// The constants and display helpers live in ./plain (no zod), so client code can use them without
// shipping zod. Re-exported here so `@mahol/core` keeps the same API.
export { PK_DIAL_CODE, formatPkPhone, pkNationalToE164 } from "./plain";

/**
 * Phone numbers for sign-in (docs/design.md S2). Pakistan only at launch: mobile numbers are
 * "+92" followed by 10 digits starting with 3 (300, 321, 345, ...).
 * Error messages are stable codes; the web app maps them to `auth.errors.<code>` in the catalogs.
 */

/** National part as typed in the PhoneInput (no country code, no trunk 0), e.g. "3001234567". */
export const nationalPhoneSchema = z
  .string({ error: "invalid_phone" })
  .regex(NATIONAL_PHONE_PATTERN, { error: "invalid_phone" });

/** Full E.164 Pakistani mobile number, e.g. "+923001234567". This is what Supabase Auth receives. */
export const phoneSchema = z
  .string({ error: "invalid_phone" })
  .trim()
  .regex(E164_PHONE_PATTERN, { error: "invalid_phone" });

export type Phone = z.infer<typeof phoneSchema>;

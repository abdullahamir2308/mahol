import type { MaholClient } from "./client";
import { toMaholDbError } from "./errors";

/** One enabled sign-in country, as `list_phone_countries()` returns it. */
export interface PhoneCountryRow {
  /** ISO 3166-1 alpha-2, e.g. "PK". */
  iso_code: string;
  /** E.164 calling code, digits only, e.g. "92". */
  calling_code: string;
  /** Catalog key: auth.countries.<name_key>. */
  name_key: string;
  /** Anchored regex for the national number, or null for any digits up to the max. */
  national_pattern: string | null;
  national_max_digits: number;
}

/**
 * Countries whose phones may sign in (enabled rows of `allowed_phone_countries`), in display
 * order. Works logged out. Validate the rows with `parsePhoneCountries` from @mahol/core.
 */
export async function listPhoneCountries(client: MaholClient): Promise<PhoneCountryRow[]> {
  const { data, error } = await client.rpc("list_phone_countries");
  if (error) throw toMaholDbError(error);
  return (Array.isArray(data) ? data : []) as PhoneCountryRow[];
}

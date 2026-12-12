import { DEFAULT_PHONE_COUNTRIES, parsePhoneCountries, type PhoneCountry } from "@mahol/core";
import { listPhoneCountries, type MaholClient } from "@mahol/db";

/**
 * Enabled sign-in countries from the database (`list_phone_countries`), in display order. Falls
 * back to the default list (Pakistan) when the call fails or returns nothing usable, so the
 * sign-in page always renders. The Auth hooks stay the real gate either way.
 */
export async function loadPhoneCountries(client: MaholClient): Promise<PhoneCountry[]> {
  try {
    const countries = parsePhoneCountries(await listPhoneCountries(client));
    return countries.length > 0 ? countries : [...DEFAULT_PHONE_COUNTRIES];
  } catch {
    return [...DEFAULT_PHONE_COUNTRIES];
  }
}

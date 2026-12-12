import { PAKISTAN_PHONE_COUNTRY, type PhoneCountry } from "@mahol/core";
import en from "@mahol/i18n/messages/en.json";
import { describe, expect, it, vi } from "vitest";
import { loadPhoneCountries } from "./phone-countries";
import { phoneCountryText, type AuthTextSource } from "./phone-country-text";

vi.mock("@mahol/db", () => ({ listPhoneCountries: vi.fn() }));
const { listPhoneCountries } = await import("@mahol/db");
const list = vi.mocked(listPhoneCountries);
const client = {} as never;

const UAE: PhoneCountry = {
  isoCode: "AE",
  callingCode: "971",
  nameKey: "ae",
  nationalPattern: "^5[0-9]{8}$",
  nationalMaxDigits: 9,
};

/** A translator over the real en `auth` catalog. */
function authT(): AuthTextSource {
  const lookup = (key: string): unknown =>
    key.split(".").reduce<unknown>((node, part) => {
      return node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined;
    }, en.auth);
  const t = ((key: string) => {
    const value = lookup(key);
    if (typeof value !== "string") throw new Error(`missing ${key}`);
    return value;
  }) as AuthTextSource;
  t.has = (key) => typeof lookup(key) === "string";
  return t;
}

describe("loadPhoneCountries", () => {
  it("returns the enabled countries from the database", async () => {
    list.mockResolvedValueOnce([
      {
        iso_code: "PK",
        calling_code: "92",
        name_key: "pk",
        national_pattern: "^3[0-9]{9}$",
        national_max_digits: 10,
      },
      {
        iso_code: "AE",
        calling_code: "971",
        name_key: "ae",
        national_pattern: "^5[0-9]{8}$",
        national_max_digits: 9,
      },
    ]);
    await expect(loadPhoneCountries(client)).resolves.toEqual([PAKISTAN_PHONE_COUNTRY, UAE]);
  });

  it("falls back to Pakistan when the list is empty or the call fails", async () => {
    list.mockResolvedValueOnce([]);
    await expect(loadPhoneCountries(client)).resolves.toEqual([PAKISTAN_PHONE_COUNTRY]);
    list.mockRejectedValueOnce(new Error("offline"));
    await expect(loadPhoneCountries(client)).resolves.toEqual([PAKISTAN_PHONE_COUNTRY]);
  });
});

describe("phoneCountryText", () => {
  it("uses the country's own strings (Pakistan keeps its launch copy)", () => {
    expect(phoneCountryText(authT(), PAKISTAN_PHONE_COUNTRY)).toEqual({
      name: en.auth.countries.pk.name,
      hint: en.auth.countries.pk.hint,
      invalid: en.auth.countries.pk.invalid,
    });
  });

  it("falls back to generic strings for a country without catalog entries", () => {
    expect(phoneCountryText(authT(), UAE)).toEqual({
      name: "AE",
      hint: en.auth.signIn.phoneHint,
      invalid: en.auth.errors.invalid_phone,
    });
  });
});

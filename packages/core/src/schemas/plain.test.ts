import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  nationalPhoneSchemaFor,
  otpSchema,
  PAKISTAN_PHONE_COUNTRY,
  phoneSchemaFor,
  type PhoneCountry,
} from "./index";
import {
  DEFAULT_PHONE_COUNTRIES,
  findPhoneCountry,
  formatPhone,
  EMAIL_OTP_LENGTH,
  isOtpCode,
  isValidNationalNumber,
  nationalToE164,
  OTP_PATTERN,
} from "./plain";

const UAE: PhoneCountry = {
  isoCode: "AE",
  callingCode: "971",
  nameKey: "ae",
  nationalPattern: "^5[0-9]{8}$",
  nationalMaxDigits: 9,
};
const ANY_DIGITS: PhoneCountry = {
  isoCode: "XX",
  callingCode: "999",
  nameKey: "xx",
  nationalPattern: null,
  nationalMaxDigits: 8,
};

describe("zod-free sign-in helpers", () => {
  it.each(["3001234567", "3451234567", "3999999999"])("accepts national number %s", (value) => {
    expect(isValidNationalNumber(PAKISTAN_PHONE_COUNTRY, value)).toBe(true);
    expect(nationalPhoneSchemaFor(PAKISTAN_PHONE_COUNTRY).safeParse(value).success).toBe(true);
  });

  it.each([
    "",
    "300123456",
    "30012345678",
    "0300123456",
    "2001234567",
    "300 1234567",
    "30012345a7",
  ])("rejects national number %j", (value) => {
    expect(isValidNationalNumber(PAKISTAN_PHONE_COUNTRY, value)).toBe(false);
    expect(nationalPhoneSchemaFor(PAKISTAN_PHONE_COUNTRY).safeParse(value).success).toBe(false);
  });

  it("answers like the zod schemas for any configured country", () => {
    const countries = [PAKISTAN_PHONE_COUNTRY, UAE, ANY_DIGITS];
    const all = phoneSchemaFor(countries);
    for (const country of countries) {
      const schema = nationalPhoneSchemaFor(country);
      for (const value of [
        "",
        "123",
        "3001234567",
        "501234567",
        "12345678",
        "123456789",
        "abc12345",
      ]) {
        expect(isValidNationalNumber(country, value), `${country.isoCode} ${value}`).toBe(
          schema.safeParse(value).success,
        );
      }
    }
    for (const value of [
      "+923001234567",
      "+971501234567",
      "+99912345678",
      "+92300",
      "3001234567",
    ]) {
      expect(findPhoneCountry(value, countries) !== undefined, value).toBe(
        all.safeParse(value).success,
      );
    }
  });

  it("accepts and rejects exactly what the one-time code schema does", () => {
    for (const value of [
      "123456",
      "000000",
      "12345",
      "1234567",
      "12345a",
      "",
      " 123456",
      "١٢٣٤٥٦",
    ]) {
      expect(isOtpCode(value), JSON.stringify(value)).toBe(otpSchema.safeParse(value).success);
    }
    expect(isOtpCode("123456")).toBe(true);
    expect(isOtpCode("12345")).toBe(false);
    expect(isOtpCode("12345678", EMAIL_OTP_LENGTH)).toBe(true);
    for (const bad of ["123456", "1234 5678", "123456789", "1234567a"])
      expect(isOtpCode(bad, EMAIL_OTP_LENGTH), bad).toBe(false);
  });

  it("builds and formats numbers for the configured country", () => {
    expect(nationalToE164(PAKISTAN_PHONE_COUNTRY, "3001234567")).toBe("+923001234567");
    expect(nationalToE164(UAE, "501234567")).toBe("+971501234567");
    expect(formatPhone("+923001234567")).toBe("+92 300 1234567");
    expect(formatPhone("+971501234567", [UAE])).toBe("+971 501 234567");
    expect(formatPhone("not a number")).toBe("not a number");
    expect(DEFAULT_PHONE_COUNTRIES).toEqual([PAKISTAN_PHONE_COUNTRY]);
  });

  it("uses one pattern for the code: the zod schema is built from it", () => {
    expect(OTP_PATTERN.test("123456")).toBe(true);
    expect(OTP_PATTERN.test("12345")).toBe(false);
  });

  it("plain.ts never imports zod (it is what keeps zod out of the sign-in page)", () => {
    const source = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "plain.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/from\s+["']zod["']/);
  });
});

import { describe, expect, it } from "vitest";
import {
  DEFAULT_PHONE_COUNTRIES,
  dialCode,
  findPhoneCountry,
  firstErrorByField,
  formatPhone,
  nationalPhoneSchema,
  nationalPhoneSchemaFor,
  nationalToE164,
  onboardingSchema,
  otpSchema,
  PAKISTAN_PHONE_COUNTRY,
  parsePhoneCountries,
  phoneSchema,
  phoneSchemaFor,
  type PhoneCountry,
  profileBasicsSchema,
  verifyOtpSchema,
  type OnboardingInput,
} from "./index";

const CITY = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const I1 = "11111111-1111-4111-8111-111111111111";
const I2 = "22222222-2222-4222-8222-222222222222";
const I3 = "33333333-3333-4333-8333-333333333333";

const valid: OnboardingInput = {
  firstName: "  Ayesha  ",
  lastInitial: "k",
  gender: "female",
  isAdult: true,
  cityId: CITY,
  interestIds: [I1, I2, I3],
  locale: "ur",
};

function errors(input: unknown) {
  const result = onboardingSchema.safeParse(input);
  if (result.success) return {};
  return firstErrorByField<string>(result.error);
}

const UAE: PhoneCountry = {
  isoCode: "AE",
  callingCode: "971",
  nameKey: "ae",
  nationalPattern: "^5[0-9]{8}$",
  nationalMaxDigits: 9,
};

describe("phone schemas", () => {
  it("defaults to Pakistan only, as the database seed", () => {
    expect(DEFAULT_PHONE_COUNTRIES).toEqual([PAKISTAN_PHONE_COUNTRY]);
    expect(dialCode(PAKISTAN_PHONE_COUNTRY)).toBe("+92");
  });

  it("accepts Pakistani mobile numbers", () => {
    expect(nationalPhoneSchema.safeParse("3001234567").success).toBe(true);
    expect(phoneSchema.parse(" +923001234567 ")).toBe("+923001234567");
    expect(nationalToE164(PAKISTAN_PHONE_COUNTRY, "3211234567")).toBe("+923211234567");
  });

  it.each(["", "0300123456", "300123456", "30012345678", "4001234567", "+92300123456", "abc"])(
    "rejects %j with invalid_phone",
    (value) => {
      const national = nationalPhoneSchema.safeParse(value);
      const e164 = phoneSchema.safeParse(value);
      expect(national.success).toBe(false);
      expect(e164.success).toBe(false);
      expect(national.error?.issues[0]?.message).toBe("invalid_phone");
      expect(e164.error?.issues[0]?.message).toBe("invalid_phone");
    },
  );

  it("rejects Pakistani landlines and countries that are not enabled", () => {
    expect(phoneSchema.safeParse("+924212345678").success).toBe(false);
    expect(phoneSchema.safeParse("+971501234567").success).toBe(false);
    expect(phoneSchema.safeParse("+14155550100").success).toBe(false);
  });

  it("rejects non-strings with invalid_phone", () => {
    expect(phoneSchema.safeParse(923001234567).error?.issues[0]?.message).toBe("invalid_phone");
  });

  it("follows the enabled list when a second country is on", () => {
    const both = [PAKISTAN_PHONE_COUNTRY, UAE];
    const schema = phoneSchemaFor(both);
    expect(schema.safeParse("+971501234567").success).toBe(true);
    expect(schema.safeParse("+923001234567").success).toBe(true);
    expect(schema.safeParse("+97141234567").success).toBe(false); // UAE landline
    expect(findPhoneCountry("+971501234567", both)).toBe(UAE);
    expect(nationalPhoneSchemaFor(UAE).safeParse("501234567").success).toBe(true);
    expect(nationalPhoneSchemaFor(UAE).safeParse("3001234567").success).toBe(false);
  });

  it("without a pattern accepts digits up to the country's maximum", () => {
    const open: PhoneCountry = { ...UAE, nationalPattern: null, nationalMaxDigits: 10 };
    expect(nationalPhoneSchemaFor(open).safeParse("4123456").success).toBe(true);
    expect(nationalPhoneSchemaFor(open).safeParse("12345678901").success).toBe(false);
    expect(nationalPhoneSchemaFor(open).safeParse("123").success).toBe(false);
  });

  it("checks only the length when a pattern can't be compiled in JavaScript", () => {
    const odd: PhoneCountry = { ...UAE, nationalPattern: "^[[:digit:]]{9}$(" };
    expect(nationalPhoneSchemaFor(odd).safeParse("501234567").success).toBe(true);
    expect(nationalPhoneSchemaFor(odd).safeParse("5012345678").success).toBe(false);
  });

  it("formats numbers for display", () => {
    expect(formatPhone("+923001234567")).toBe("+92 300 1234567");
    expect(formatPhone("+971501234567", [UAE])).toBe("+971 501 234567");
    expect(formatPhone("+1555")).toBe("+1555");
  });

  it("parses list_phone_countries rows and drops bad or duplicate ones", () => {
    const rows = [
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
        national_pattern: null,
        national_max_digits: 9,
      },
      {
        iso_code: "PK",
        calling_code: "92",
        name_key: "pk",
        national_pattern: null,
        national_max_digits: 10,
      },
      {
        iso_code: "xx",
        calling_code: "+1",
        name_key: "x",
        national_pattern: null,
        national_max_digits: 3,
      },
      null,
    ];
    expect(parsePhoneCountries(rows)).toEqual([
      PAKISTAN_PHONE_COUNTRY,
      {
        isoCode: "AE",
        callingCode: "971",
        nameKey: "ae",
        nationalPattern: null,
        nationalMaxDigits: 9,
      },
    ]);
    expect(parsePhoneCountries(null)).toEqual([]);
    expect(parsePhoneCountries({})).toEqual([]);
  });
});

describe("otp schemas", () => {
  it("accepts exactly six digits", () => {
    expect(otpSchema.safeParse("123456").success).toBe(true);
    expect(verifyOtpSchema.safeParse({ phone: "+923001234567", token: "000000" }).success).toBe(
      true,
    );
  });

  it.each(["12345", "1234567", "12345a", "", "۱۲۳۴۵۶"])("rejects %j", (value) => {
    const result = otpSchema.safeParse(value);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("invalid_code_format");
  });
});

describe("onboardingSchema", () => {
  it("accepts a complete profile and normalises it", () => {
    expect(onboardingSchema.parse(valid)).toEqual({
      ...valid,
      firstName: "Ayesha",
      lastInitial: "K",
    });
  });

  it("accepts Urdu names and initials", () => {
    const parsed = onboardingSchema.parse({ ...valid, firstName: "عائشہ", lastInitial: "خ" });
    expect(parsed.firstName).toBe("عائشہ");
    expect(parsed.lastInitial).toBe("خ");
  });

  it("collapses inner whitespace and allows hyphens and apostrophes", () => {
    expect(onboardingSchema.parse({ ...valid, firstName: "Mary   Ann" }).firstName).toBe(
      "Mary Ann",
    );
    expect(onboardingSchema.safeParse({ ...valid, firstName: "O'Neil-Khan" }).success).toBe(true);
  });

  it("removes duplicate interests before counting", () => {
    expect(errors({ ...valid, interestIds: [I1, I1, I2] })).toEqual({
      interestIds: "interests_min",
    });
    expect(onboardingSchema.parse({ ...valid, interestIds: [I1, I2, I3, I1] }).interestIds).toEqual(
      [I1, I2, I3],
    );
  });

  it.each([
    [{ firstName: "" }, { firstName: "first_name_required" }],
    [{ firstName: "   " }, { firstName: "first_name_required" }],
    [{ firstName: "a".repeat(51) }, { firstName: "first_name_too_long" }],
    [{ firstName: "R2D2" }, { firstName: "first_name_invalid" }],
    [{ firstName: "<script>" }, { firstName: "first_name_invalid" }],
    [{ lastInitial: "" }, { lastInitial: "last_initial_required" }],
    [{ lastInitial: "KH" }, { lastInitial: "last_initial_invalid" }],
    [{ lastInitial: "1" }, { lastInitial: "last_initial_invalid" }],
    [{ gender: undefined }, { gender: "gender_required" }],
    [{ gender: "other" }, { gender: "gender_required" }],
    [{ isAdult: undefined }, { isAdult: "age_required" }],
    [{ isAdult: null }, { isAdult: "age_required" }],
    [{ isAdult: false }, { isAdult: "under_18" }],
    [{ cityId: "" }, { cityId: "city_required" }],
    [{ cityId: "lahore" }, { cityId: "city_required" }],
    [{ interestIds: [] }, { interestIds: "interests_min" }],
    [{ interestIds: [I1, I2] }, { interestIds: "interests_min" }],
    [{ interestIds: ["nope", I2, I3] }, { interestIds: "invalid_format" }],
    [{ locale: "fr" }, { locale: "language_required" }],
  ])("%j -> %j", (patch, expected) => {
    const result = errors({ ...valid, ...patch });
    for (const [field, code] of Object.entries(expected)) {
      if (code === "invalid_format") expect(result).toHaveProperty(field);
      else expect(result).toEqual({ [field]: code });
    }
  });

  it("rejects more than 20 interests", () => {
    const many = Array.from(
      { length: 21 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    expect(errors({ ...valid, interestIds: many })).toEqual({ interestIds: "interests_max" });
  });

  it("reports every missing field of an empty form", () => {
    expect(Object.keys(errors({})).sort()).toEqual(
      ["cityId", "firstName", "gender", "interestIds", "isAdult", "lastInitial", "locale"].sort(),
    );
  });
});

describe("profileBasicsSchema", () => {
  it("validates the editable basics without gender", () => {
    expect(
      profileBasicsSchema.parse({ firstName: "Ali", lastInitial: "r", cityId: CITY, locale: "en" }),
    ).toEqual({ firstName: "Ali", lastInitial: "R", cityId: CITY, locale: "en" });
    expect(profileBasicsSchema.safeParse({ firstName: "Ali" }).success).toBe(false);
  });
});

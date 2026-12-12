import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { nationalPhoneSchema, otpSchema, phoneSchema } from "./index";
import {
  E164_PHONE_PATTERN,
  formatPkPhone,
  isNationalPhone,
  isOtpCode,
  NATIONAL_PHONE_PATTERN,
  OTP_PATTERN,
  pkNationalToE164,
} from "./plain";

describe("zod-free sign-in helpers", () => {
  it.each(["3001234567", "3451234567", "3999999999"])("accepts national number %s", (value) => {
    expect(isNationalPhone(value)).toBe(true);
    expect(nationalPhoneSchema.safeParse(value).success).toBe(true);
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
    expect(isNationalPhone(value)).toBe(false);
    expect(nationalPhoneSchema.safeParse(value).success).toBe(false);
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
  });

  it("builds and formats Pakistani numbers", () => {
    expect(pkNationalToE164("3001234567")).toBe("+923001234567");
    expect(phoneSchema.safeParse(pkNationalToE164("3001234567")).success).toBe(true);
    expect(formatPkPhone("+923001234567")).toBe("+92 300 1234567");
    expect(formatPkPhone("not a number")).toBe("not a number");
  });

  it("uses one pattern per rule: the zod schemas are built from these", () => {
    expect(NATIONAL_PHONE_PATTERN.test("3001234567")).toBe(true);
    expect(E164_PHONE_PATTERN.test("+923001234567")).toBe(true);
    expect(OTP_PATTERN.test("123456")).toBe(true);
  });

  it("plain.ts never imports zod (it is what keeps zod out of the sign-in page)", () => {
    const source = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "plain.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/from\s+["']zod["']/);
  });
});

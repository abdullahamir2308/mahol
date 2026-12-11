import { describe, expect, it } from "vitest";
import { parseRupees, splitCost } from "./cost";
import { fromWallTime, isWallDate, toWallTime, tzOffsetMinutes } from "./datetime";
import { initialOf } from "./initials";
import { isValidPkMobile, normalizeNationalNumber, toAsciiDigits, toE164 } from "./phone";

describe("phone", () => {
  it.each([
    ["3001234567", "3001234567"],
    ["0300 1234567", "3001234567"],
    ["0300-1234567", "3001234567"],
    ["+92 300 1234567", "3001234567"],
    ["+923001234567", "3001234567"],
    ["0092 300 1234567", "3001234567"],
    ["923001234567", "3001234567"],
    ["۰۳۰۰۱۲۳۴۵۶۷", "3001234567"], // Urdu digits
    ["٠٣٠٠١٢٣٤٥٦٧", "3001234567"], // Arabic-Indic digits
    ["(0300) 123-4567 ext", "3001234567"],
    ["", ""],
    ["abc", ""],
  ])("normalises %j to %j", (input, expected) => {
    expect(normalizeNationalNumber(input)).toBe(expected);
  });

  it("does not strip a leading 92 from a short, partially typed number", () => {
    expect(normalizeNationalNumber("92")).toBe("92");
    expect(normalizeNationalNumber("9230")).toBe("9230");
  });

  it("caps the national number at 10 digits", () => {
    expect(normalizeNationalNumber("30012345678999")).toBe("3001234567");
  });

  it("converts Urdu and Arabic-Indic digits", () => {
    expect(toAsciiDigits("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩")).toBe("01234567890123456789");
  });

  it("builds E.164 and validates Pakistani mobiles", () => {
    expect(toE164("0300 1234567")).toBe("+923001234567");
    expect(toE164("3001234567", "+44")).toBe("+443001234567");
    expect(isValidPkMobile("3001234567")).toBe(true);
    expect(isValidPkMobile("300123456")).toBe(false); // too short
    expect(isValidPkMobile("2001234567")).toBe(false); // mobiles start with 3
    expect(isValidPkMobile("30012345678")).toBe(false);
    expect(isValidPkMobile("")).toBe(false);
  });
});

describe("splitCost", () => {
  it("splits evenly", () => {
    expect(splitCost(5000, 10)).toEqual({
      kind: "split",
      total: 5000,
      people: 10,
      perPerson: 500,
      roundedUp: false,
    });
  });

  it("rounds the per-person share up and flags it", () => {
    expect(splitCost(1000, 3)).toEqual({
      kind: "split",
      total: 1000,
      people: 3,
      perPerson: 334,
      roundedUp: true,
    });
    expect(splitCost(1, 50)).toMatchObject({ perPerson: 1, roundedUp: true });
  });

  it("treats zero as free, even with odd people counts", () => {
    expect(splitCost(0, 10)).toEqual({ kind: "free" });
    expect(splitCost(0, 0)).toEqual({ kind: "free" });
    expect(splitCost(0.4, 5)).toEqual({ kind: "free" }); // rounds to 0 rupees
  });

  it("rejects negative, non-finite and missing people", () => {
    expect(splitCost(-1, 5)).toEqual({ kind: "invalid" });
    expect(splitCost(Number.NaN, 5)).toEqual({ kind: "invalid" });
    expect(splitCost(Number.POSITIVE_INFINITY, 5)).toEqual({ kind: "invalid" });
    expect(splitCost(500, 0)).toEqual({ kind: "invalid" });
    expect(splitCost(500, -2)).toEqual({ kind: "invalid" });
    expect(splitCost(500, 2.5)).toEqual({ kind: "invalid" });
  });

  it("rounds fractional totals to whole rupees (no decimals)", () => {
    expect(splitCost(999.6, 2)).toMatchObject({ total: 1000, perPerson: 500 });
  });
});

describe("parseRupees", () => {
  it("parses typed amounts in any digit system", () => {
    expect(parseRupees("5,000")).toBe(5000);
    expect(parseRupees("Rs 500")).toBe(500);
    expect(parseRupees("٥٠٠٠")).toBe(5000);
    expect(parseRupees("۱۲۰۰")).toBe(1200);
    expect(parseRupees("0")).toBe(0);
  });
  it("returns null for empty or unusable input", () => {
    expect(parseRupees("")).toBeNull();
    expect(parseRupees("abc")).toBeNull();
    expect(parseRupees("9".repeat(30))).toBeNull();
  });
});

describe("Karachi date helpers", () => {
  it("Karachi is UTC+5 all year", () => {
    expect(tzOffsetMinutes(new Date("2026-01-15T00:00:00Z"))).toBe(300);
    expect(tzOffsetMinutes(new Date("2026-07-15T00:00:00Z"))).toBe(300);
  });

  it("converts an instant to Karachi wall time and back", () => {
    expect(toWallTime("2026-12-20T13:00:00.000Z")).toBe("2026-12-20T18:00");
    expect(fromWallTime("2026-12-20T18:00")).toBe("2026-12-20T13:00:00.000Z");
  });

  it("crosses midnight correctly", () => {
    expect(toWallTime("2026-12-20T20:30:00Z")).toBe("2026-12-21T01:30");
    expect(fromWallTime("2026-12-21T01:30")).toBe("2026-12-20T20:30:00.000Z");
  });

  it("round-trips arbitrary instants", () => {
    for (const iso of [
      "2026-03-01T00:00:00.000Z",
      "2027-02-28T23:55:00.000Z",
      "2026-12-31T19:00:00.000Z",
    ]) {
      expect(fromWallTime(toWallTime(iso))).toBe(iso);
    }
  });

  it("honours other time zones (offset logic is not hard-coded)", () => {
    expect(toWallTime("2026-07-01T12:00:00Z", "America/New_York")).toBe("2026-07-01T08:00");
    expect(fromWallTime("2026-07-01T08:00", "America/New_York")).toBe("2026-07-01T12:00:00.000Z");
    expect(fromWallTime("2026-01-01T08:00", "America/New_York")).toBe("2026-01-01T13:00:00.000Z");
  });

  it("rejects invalid wall times", () => {
    expect(fromWallTime("")).toBeNull();
    expect(fromWallTime("not a date")).toBeNull();
    expect(fromWallTime("2026-02-31T10:00")).toBeNull();
    expect(fromWallTime("2026-12-20T25:00")).toBeNull();
    expect(fromWallTime("2026-12-20T10:60")).toBeNull();
    expect(toWallTime("garbage")).toBe("");
  });

  it("validates calendar dates", () => {
    expect(isWallDate("2026-12-20")).toBe(true);
    expect(isWallDate("2026-02-29")).toBe(false);
    expect(isWallDate("2028-02-29")).toBe(true);
    expect(isWallDate("2026-13-01")).toBe(false);
    expect(isWallDate("20-12-2026")).toBe(false);
  });
});

describe("initialOf", () => {
  it("uppercases the first letter", () => {
    expect(initialOf("maryam")).toBe("M");
    expect(initialOf("  ali")).toBe("A");
  });
  it("handles Urdu names", () => {
    expect(initialOf("مریم")).toBe("م");
  });
  it("falls back for empty names", () => {
    expect(initialOf("")).toBe("?");
    expect(initialOf("   ")).toBe("?");
  });
});

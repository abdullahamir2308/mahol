import { MaholDbError } from "@mahol/db";
import { describe, expect, it } from "vitest";
import { ageText } from "@/app/admin/_lib/age";
import { ADMIN_ERROR_KEYS, adminErrorKey } from "./errors";
import { chunk, distinct, pageOf, personName, shortId } from "./format";

describe("adminErrorKey", () => {
  it("reads the database code from the message", () => {
    expect(adminErrorKey(new MaholDbError("forbidden", "forbidden", null, null))).toBe("forbidden");
    expect(adminErrorKey({ message: "duplicate_plan" })).toBe("duplicate_plan");
    expect(adminErrorKey({ message: " host_not_allowed " })).toBe("host_not_allowed");
    expect(adminErrorKey({ message: "report_not_found" })).toBe("not_found");
    expect(adminErrorKey({ message: "account_inactive" })).toBe("forbidden");
  });

  it("falls back to unknown for anything else", () => {
    expect(adminErrorKey(new Error("connection reset"))).toBe("unknown");
    expect(adminErrorKey(null)).toBe("unknown");
    expect(adminErrorKey("boom")).toBe("unknown");
    expect(adminErrorKey({ message: "new row violates row-level security policy" })).toBe(
      "unknown",
    );
  });

  it("only ever returns a listed key", () => {
    for (const message of ["forbidden", "rate_limited", "invalid_state", "starts_in_past", "zzz"]) {
      expect(ADMIN_ERROR_KEYS).toContain(adminErrorKey({ message }));
    }
  });
});

describe("format helpers", () => {
  it("names a person like the rest of the app", () => {
    expect(personName({ first_name: "Ayesha", last_initial: "K" })).toBe("Ayesha K.");
    expect(personName({ first_name: " Ayesha ", last_initial: null })).toBe("Ayesha");
    expect(personName({ first_name: null, last_initial: null })).toBeNull();
    expect(personName(null)).toBeNull();
  });

  it("shortens ids", () => {
    expect(shortId("12345678-aaaa")).toBe("12345678");
    expect(shortId(null)).toBe("");
  });

  it("chunks, de-duplicates and pages", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(distinct(["a", null, "b", "a", "", undefined])).toEqual(["a", "b"]);
    expect(pageOf([1, 2, 3], 2)).toEqual({ items: [1, 2], hasMore: true });
    expect(pageOf([1, 2], 2)).toEqual({ items: [1, 2], hasMore: false });
  });
});

describe("ageText", () => {
  it("picks the biggest useful unit", () => {
    expect(ageText(5 * 60_000)).toMatchObject({ key: "age.minutes", values: { minutes: 5 } });
    expect(ageText(5 * 3_600_000 + 20 * 60_000)).toMatchObject({
      key: "age.hours",
      values: { hours: 5, minutes: 20 },
    });
    expect(ageText(30 * 3_600_000)).toMatchObject({
      key: "age.days",
      values: { days: 1, hours: 6 },
    });
    expect(ageText(-5)).toMatchObject({ key: "age.minutes", values: { minutes: 0 } });
  });
});

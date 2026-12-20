import { describe, expect, it } from "vitest";
import {
  containsPii,
  isSensitiveKey,
  REDACTED,
  scrubSharePath,
  scrubString,
  scrubUrl,
  scrubValue,
} from "./pii";

describe("scrubString", () => {
  it.each([
    ["+923001234567", "[phone]"],
    ["+92 300 1234567", "[phone]"],
    ["0300-1234567", "[phone]"],
    ["03001234567", "[phone]"],
    ["(+92) 300 1234567", "[phone]"],
    ["0092 300 1234567", "[phone]"],
    ["+1 (415) 555-0132", "[phone]"],
  ])("replaces the phone number %s", (input, expected) => {
    expect(scrubString(`call ${input} now`)).toBe(`call ${expected} now`);
  });

  it("replaces emails", () => {
    expect(scrubString("mail ali.khan+test@example.co.uk please")).toBe("mail [email] please");
  });

  it("leaves ids, dates and short numbers alone", () => {
    const text =
      "plan 123e4567-e89b-12d3-a456-426614174000 on 2026-12-11 at 18:30, 12 spots, 1500 PKR";
    expect(scrubString(text)).toBe(text);
  });

  it("leaves hex trace ids alone", () => {
    const trace = "4bf92f3577b34da6a3ce929d0e0e4736";
    expect(scrubString(trace)).toBe(trace);
  });
});

describe("containsPii", () => {
  it("detects emails and phone numbers", () => {
    expect(containsPii("a@b.co")).toBe(true);
    expect(containsPii("+923001234567")).toBe(true);
    expect(containsPii("lahore")).toBe(false);
    expect(containsPii("123e4567-e89b-12d3-a456-426614174000")).toBe(false);
  });
});

describe("isSensitiveKey", () => {
  it.each(["phone", "phone_number", "Email", "otp", "password", "Authorization", "cookie"])(
    "treats %s as sensitive",
    (key) => expect(isSensitiveKey(key)).toBe(true),
  );
  it.each(["first_name", "lastName", "x-forwarded-for", "x-real-ip", "access_token"])(
    "treats %s as sensitive",
    (key) => expect(isSensitiveKey(key)).toBe(true),
  );
  it.each(["plan_id", "city", "category", "route", "duration_ms", "request_id"])(
    "does not treat %s as sensitive",
    (key) => expect(isSensitiveKey(key)).toBe(false),
  );
});

describe("scrubUrl", () => {
  it("maps family share tokens to the route pattern (the token is the credential)", () => {
    const token = "AbC-123_xyzAbC-123_xyzAbC-123_xyzAbC-123_x";
    expect(scrubUrl(`/share/${token}`)).toBe("/share/[token]");
    expect(scrubUrl(`https://mahol.app/share/${token}?utm=wa#top`)).toBe(
      "https://mahol.app/share/[token]?utm=wa#top",
    );
    expect(scrubUrl("/share/[token]")).toBe("/share/[token]");
    expect(scrubUrl(`/p/abc?next=/x`)).toBe("/p/abc?next=/x");
    expect(scrubSharePath(`GET /share/${token} 200`)).toBe("GET /share/[token] 200");
  });

  it("redacts sensitive query parameters and keeps the rest", () => {
    const url = scrubUrl("https://mahol.test/sign-in?phone=%2B923001234567&next=/p/abc&otp=123456");
    expect(url).toBe(
      `https://mahol.test/sign-in?phone=${encodeURIComponent(REDACTED)}&next=/p/abc&otp=${encodeURIComponent(REDACTED)}`,
    );
  });

  it("scrubs phone numbers and emails inside other values and the path", () => {
    expect(scrubUrl("/u/ali@example.com?ref=03001234567")).toBe("/u/[email]?ref=[phone]");
  });

  it("keeps a hash and tolerates URLs without a query", () => {
    expect(scrubUrl("/p/abc#top")).toBe("/p/abc#top");
    expect(scrubUrl("/p/abc?x=1#top")).toBe("/p/abc?x=1#top");
  });

  it("survives malformed percent-encoding", () => {
    expect(() => scrubUrl("/x?%E0%A4%A=1")).not.toThrow();
  });
});

describe("scrubValue", () => {
  it("redacts sensitive keys at any depth and scrubs strings", () => {
    expect(
      scrubValue({
        plan_id: "p1",
        phone: "+923001234567",
        nested: {
          email: "a@b.co",
          note: "reach me on 03001234567",
          list: [{ otp: "1234" }, "a@b.co"],
        },
      }),
    ).toEqual({
      plan_id: "p1",
      phone: REDACTED,
      nested: {
        email: REDACTED,
        note: "reach me on [phone]",
        list: [{ otp: REDACTED }, "[email]"],
      },
    });
  });

  it("turns errors into plain objects with scrubbed text", () => {
    const error = new Error("failed for ali@example.com");
    const result = scrubValue(error) as Record<string, unknown>;
    expect(result.name).toBe("Error");
    expect(result.message).toBe("failed for [email]");
    expect(String(result.stack)).not.toContain("ali@example.com");
  });

  it("handles bigint, dates, functions, null and circular references without throwing", () => {
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    const result = scrubValue({
      big: 10n,
      when: new Date("2026-12-11T00:00:00.000Z"),
      fn: () => 1,
      nothing: null,
      circular,
    }) as Record<string, unknown>;
    expect(result.big).toBe("10");
    expect(result.when).toBe("2026-12-11T00:00:00.000Z");
    expect(result.fn).toBeUndefined();
    expect(result.nothing).toBeNull();
    expect(() => JSON.stringify(result)).not.toThrow();
  });

  it("does not mutate its input", () => {
    const input = { phone: "03001234567", ok: "fine" };
    scrubValue(input);
    expect(input).toEqual({ phone: "03001234567", ok: "fine" });
  });
});

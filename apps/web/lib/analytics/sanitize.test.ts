import { describe, expect, it } from "vitest";
import { isSafeDistinctId, sanitizeProperties } from "./sanitize";

const UUID = "123e4567-e89b-12d3-a456-426614174000";

describe("sanitizeProperties", () => {
  it("passes allowed properties with safe values through unchanged", () => {
    const result = sanitizeProperties("plan_viewed", {
      plan_id: UUID,
      category: "hiking",
      audience: "women_only",
      source: "share_link",
    });
    expect(result.properties).toEqual({
      plan_id: UUID,
      category: "hiking",
      audience: "women_only",
      source: "share_link",
    });
    expect(result.dropped).toEqual([]);
  });

  it("keeps numbers and booleans", () => {
    expect(
      sanitizeProperties("onboarding_completed", { city: "lahore", interests_count: 4 }),
    ).toEqual({
      properties: { city: "lahore", interests_count: 4 },
      dropped: [],
    });
    expect(sanitizeProperties("membership_cancelled", { late: false }).properties).toEqual({
      late: false,
    });
  });

  it("strips properties that are not on the allow-list for the event", () => {
    const result = sanitizeProperties("plan_shared", {
      channel: "whatsapp",
      phone: "+923001234567",
      email: "ali@example.com",
      first_name: "Ali",
    });
    expect(result.properties).toEqual({ channel: "whatsapp" });
    expect(result.dropped.sort()).toEqual(["email", "first_name", "phone"]);
  });

  it("strips allowed properties whose value looks like a phone number or an email", () => {
    expect(
      sanitizeProperties("onboarding_completed", { city: "+923001234567", interests_count: 3 }),
    ).toEqual({ properties: { interests_count: 3 }, dropped: ["city"] });
    expect(
      sanitizeProperties("onboarding_completed", { city: "ali@example.com", interests_count: 3 })
        .properties,
    ).toEqual({ interests_count: 3 });
    expect(
      sanitizeProperties("onboarding_completed", { city: "03001234567", interests_count: 3 })
        .properties,
    ).toEqual({ interests_count: 3 });
  });

  it("strips free text: sentences, names with spaces, non-ASCII text, long strings", () => {
    const result = sanitizeProperties("onboarding_completed", {
      city: "Ali Khan",
      interests_count: 3,
    });
    expect(result.properties).toEqual({ interests_count: 3 });
    expect(sanitizeProperties("plan_shared", { channel: "میرا نام علی ہے" }).properties).toEqual(
      {},
    );
    expect(sanitizeProperties("plan_viewed", { category: "a".repeat(65) }).properties).toEqual({});
    expect(sanitizeProperties("plan_viewed", { category: "a".repeat(64) }).properties).toEqual({
      category: "a".repeat(64),
    });
  });

  it("strips values of the wrong type: objects, arrays, null, NaN, Infinity, functions", () => {
    const result = sanitizeProperties("onboarding_completed", {
      city: { name: "Lahore" },
      interests_count: Number.NaN,
    });
    expect(result.properties).toEqual({});
    expect(
      sanitizeProperties("plan_viewed", { category: ["a"], plan_id: null }).properties,
    ).toEqual({});
    expect(sanitizeProperties("plan_viewed", { category: () => "x" }).properties).toEqual({});
    expect(
      sanitizeProperties("onboarding_completed", { interests_count: Infinity }).properties,
    ).toEqual({});
  });

  it("sends nothing for an event the catalogue does not know", () => {
    expect(sanitizeProperties("made_up_event", { city: "lahore" })).toEqual({
      properties: {},
      dropped: ["city"],
    });
  });

  it("treats missing props as empty and non-object props as fully dropped", () => {
    expect(sanitizeProperties("plan_created", undefined)).toEqual({ properties: {}, dropped: [] });
    expect(sanitizeProperties("plan_created", null)).toEqual({ properties: {}, dropped: [] });
    expect(sanitizeProperties("plan_created", "+923001234567").properties).toEqual({});
    expect(sanitizeProperties("plan_created", ["a"]).properties).toEqual({});
  });

  it("never reports values, only names, in `dropped`", () => {
    const { dropped } = sanitizeProperties("plan_shared", { phone: "+923001234567" });
    expect(JSON.stringify(dropped)).not.toContain("923001234567");
  });
});

describe("isSafeDistinctId", () => {
  it("accepts a Supabase user id and opaque tokens", () => {
    expect(isSafeDistinctId(UUID)).toBe(true);
    expect(isSafeDistinctId("anon-7f3a9c")).toBe(true);
  });

  it.each(["+923001234567", "03001234567", "ali@example.com", "Ali Khan", "", "x".repeat(65)])(
    "refuses %j",
    (value) => expect(isSafeDistinctId(value)).toBe(false),
  );

  it("refuses non-strings", () => {
    expect(isSafeDistinctId(undefined)).toBe(false);
    expect(isSafeDistinctId(42)).toBe(false);
  });
});

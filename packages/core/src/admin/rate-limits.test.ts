import { describe, expect, it } from "vitest";
import {
  mergeRateLimitOverrides,
  parseRateLimitForm,
  rateLimitFormValues,
  RATE_LIMITS,
  RATE_LIMIT_NAMES,
} from "./rate-limits";

describe("parseRateLimitForm", () => {
  it("treats blanks as no override", () => {
    expect(parseRateLimitForm({})).toEqual({ ok: true, overrides: {} });
    expect(parseRateLimitForm({ msg: "", join: "  " })).toEqual({ ok: true, overrides: {} });
  });

  it("reads whole numbers from 1 to 1,000,000", () => {
    expect(parseRateLimitForm({ msg: "30", plan_create: " 500 ", join: "1000000" })).toEqual({
      ok: true,
      overrides: { msg: 30, plan_create: 500, join: 1_000_000 },
    });
  });

  it("names every field that is not valid", () => {
    expect(
      parseRateLimitForm({
        msg: "0",
        join: "1.5",
        report: "abc",
        verification: "1000001",
        family_link: "-3",
        plan_create: "5",
      }),
    ).toEqual({
      ok: false,
      invalid: ["join", "msg", "report", "family_link", "verification"].sort(
        (a, b) => RATE_LIMIT_NAMES.indexOf(a as never) - RATE_LIMIT_NAMES.indexOf(b as never),
      ),
    });
  });

  it("refuses unknown fields and non-string values", () => {
    expect(parseRateLimitForm({ msg: "5", sneaky: "9" }).ok).toBe(false);
    expect(parseRateLimitForm({ msg: 5 }).ok).toBe(false);
    expect(parseRateLimitForm(null).ok).toBe(false);
  });
});

describe("merge and display", () => {
  it("replaces the managed names and keeps the others", () => {
    expect(mergeRateLimitOverrides({ msg: 20, other_limit: 7, join: 3 }, { msg: 30 })).toEqual({
      other_limit: 7,
      msg: 30,
    });
    expect(mergeRateLimitOverrides({ msg: 20 }, {})).toEqual({});
  });
  it("drops garbage in the stored value", () => {
    expect(mergeRateLimitOverrides({ x: "5", y: 0, z: 2.5, ok_one: 4 }, {})).toEqual({ ok_one: 4 });
    expect(mergeRateLimitOverrides(null, { msg: 2 })).toEqual({ msg: 2 });
    expect(mergeRateLimitOverrides([1, 2], { msg: 2 })).toEqual({ msg: 2 });
  });
  it("shows the stored values as form text", () => {
    expect(rateLimitFormValues({ msg: 30, join: "x" })).toEqual({
      plan_create: "",
      join: "",
      msg: "30",
      report: "",
      family_link: "",
      verification: "",
    });
    expect(rateLimitFormValues(undefined).msg).toBe("");
  });
  it("lists a default for every name", () => {
    expect(RATE_LIMITS.map((l) => l.name)).toEqual([...RATE_LIMIT_NAMES]);
    expect(RATE_LIMITS.every((l) => l.defaultLimit >= 1)).toBe(true);
  });
});

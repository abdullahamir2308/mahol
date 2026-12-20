import { describe, expect, it } from "vitest";
import {
  parseRateLimitPatch,
  rateLimitFormValues,
  rateLimitMax,
  rateLimitPatchFromForm,
  RATE_LIMITS,
  RATE_LIMIT_NAMES,
  type RateLimitName,
} from "./rate-limits";

const blank = (): Record<RateLimitName, string> =>
  Object.fromEntries(RATE_LIMIT_NAMES.map((n) => [n, ""])) as Record<RateLimitName, string>;

describe("limits", () => {
  it("lists a default and a sane maximum for every name", () => {
    expect(RATE_LIMITS.map((l) => l.name)).toEqual([...RATE_LIMIT_NAMES]);
    expect(RATE_LIMITS.every((l) => l.defaultLimit >= 1 && l.max >= l.defaultLimit)).toBe(true);
    // Nothing near the old 1,000,000: the maximum is a small multiple of the default.
    expect(RATE_LIMITS.every((l) => l.max <= 10_000)).toBe(true);
  });
  it("matches the maxima in patch_rate_limit_overrides", () => {
    expect(Object.fromEntries(RATE_LIMITS.map((l) => [l.name, l.max]))).toEqual({
      plan_create: 200,
      join: 100,
      msg: 60,
      report: 50,
      family_link: 100,
      verification: 20,
      host_lookup: 10_000,
    });
    expect(rateLimitMax("msg")).toBe(60);
    expect(rateLimitMax("nope")).toBeNull();
  });
});

describe("parseRateLimitPatch", () => {
  it("accepts numbers up to the maximum and null to remove", () => {
    expect(parseRateLimitPatch({ msg: 60, plan_create: 1, report: null })).toEqual({
      ok: true,
      patch: { msg: 60, plan_create: 1, report: null },
    });
  });

  it("names every field above its maximum or not a whole number", () => {
    expect(
      parseRateLimitPatch({
        msg: 61,
        join: 1.5,
        report: "5",
        verification: 21,
        family_link: -3,
        plan_create: 5,
        host_lookup: 0,
      }),
    ).toEqual({
      ok: false,
      invalid: ["join", "msg", "report", "family_link", "verification", "host_lookup"],
    });
    expect(parseRateLimitPatch({ msg: 1_000_000 }).ok).toBe(false);
  });

  it("refuses unknown names, empty patches and other shapes", () => {
    expect(parseRateLimitPatch({ msg: 5, sneaky: 9 }).ok).toBe(false);
    expect(parseRateLimitPatch({}).ok).toBe(false);
    expect(parseRateLimitPatch([]).ok).toBe(false);
    expect(parseRateLimitPatch(null).ok).toBe(false);
    expect(parseRateLimitPatch("msg").ok).toBe(false);
  });
});

describe("rateLimitPatchFromForm", () => {
  it("sends only the fields that changed", () => {
    const initial = { ...blank(), msg: "30", report: "20" };
    expect(rateLimitPatchFromForm(initial, { ...initial, join: " 40 " })).toEqual({
      patch: { join: 40 },
      invalid: [],
    });
    expect(rateLimitPatchFromForm(initial, initial)).toEqual({ patch: {}, invalid: [] });
  });

  it("turns a field emptied by the admin into a removal", () => {
    const initial = { ...blank(), msg: "30" };
    expect(rateLimitPatchFromForm(initial, { ...initial, msg: "  " })).toEqual({
      patch: { msg: null },
      invalid: [],
    });
  });

  it("leaves a stored value above the maximum alone until that field is edited", () => {
    const initial = { ...blank(), msg: "100000" };
    expect(rateLimitPatchFromForm(initial, { ...initial, report: "5" })).toEqual({
      patch: { report: 5 },
      invalid: [],
    });
    expect(rateLimitPatchFromForm(initial, { ...initial, msg: "100000 " }).patch).toEqual({});
    expect(rateLimitPatchFromForm(initial, { ...initial, msg: "99999" })).toEqual({
      patch: {},
      invalid: ["msg"],
    });
  });

  it("names fields that are not whole numbers or are too high", () => {
    const initial = blank();
    expect(
      rateLimitPatchFromForm(initial, {
        ...initial,
        msg: "61",
        join: "1.5",
        report: "abc",
        plan_create: "200",
        family_link: "0",
      }),
    ).toEqual({ patch: { plan_create: 200 }, invalid: ["join", "msg", "report", "family_link"] });
  });
});

describe("rateLimitFormValues", () => {
  it("shows the stored values as form text", () => {
    expect(rateLimitFormValues({ msg: 30, join: "x" })).toEqual({
      plan_create: "",
      join: "",
      msg: "30",
      report: "",
      family_link: "",
      verification: "",
      host_lookup: "",
    });
    expect(rateLimitFormValues(undefined).msg).toBe("");
    expect(rateLimitFormValues([1, 2]).msg).toBe("");
  });
});

import { describe, expect, it } from "vitest";
import { defaultLocale, dirOf, isLocale, locales, pickMessages, resolveLocale } from "./index";

describe("locales", () => {
  it("supports en and ur with en as default", () => {
    expect(locales).toEqual(["en", "ur"]);
    expect(defaultLocale).toBe("en");
  });

  it("isLocale narrows only supported locales", () => {
    expect(isLocale("en")).toBe(true);
    expect(isLocale("ur")).toBe(true);
    expect(isLocale("fr")).toBe(false);
    expect(isLocale("")).toBe(false);
    expect(isLocale(undefined)).toBe(false);
    expect(isLocale(null)).toBe(false);
  });

  it("ur is RTL, en is LTR", () => {
    expect(dirOf("ur")).toBe("rtl");
    expect(dirOf("en")).toBe("ltr");
  });
});

describe("resolveLocale", () => {
  it("prefers a valid cookie over the header", () => {
    expect(resolveLocale({ cookie: "ur", acceptLanguage: "en-US,en;q=0.9" })).toBe("ur");
  });

  it("ignores an invalid cookie and falls back to the header", () => {
    expect(resolveLocale({ cookie: "xx", acceptLanguage: "ur-PK,ur;q=0.9" })).toBe("ur");
  });

  it("uses q-weights, not order", () => {
    expect(resolveLocale({ acceptLanguage: "en;q=0.4, ur;q=0.8" })).toBe("ur");
    expect(resolveLocale({ acceptLanguage: "ur;q=0.2, en;q=0.9" })).toBe("en");
  });

  it("breaks ties by order and skips unsupported or q=0 languages", () => {
    expect(resolveLocale({ acceptLanguage: "fr, ur, en" })).toBe("ur");
    expect(resolveLocale({ acceptLanguage: "ur;q=0, en;q=0.1" })).toBe("en");
  });

  it("matches regional tags by their primary subtag", () => {
    expect(resolveLocale({ acceptLanguage: "UR-PK" })).toBe("ur");
    expect(resolveLocale({ acceptLanguage: "en-GB" })).toBe("en");
  });

  it("falls back to the default for missing, empty or garbage input", () => {
    expect(resolveLocale({})).toBe("en");
    expect(resolveLocale({ cookie: null, acceptLanguage: null })).toBe("en");
    expect(resolveLocale({ acceptLanguage: "" })).toBe("en");
    expect(resolveLocale({ acceptLanguage: "zz;q=abc,,;;" })).toBe("en");
    expect(resolveLocale({ acceptLanguage: "de,fr;q=0.8" })).toBe("en");
  });
});

describe("pickMessages", () => {
  it("returns only the requested namespaces", () => {
    const all = { a: { x: "1" }, b: { y: "2" }, c: { z: "3" } };
    expect(pickMessages(all, ["a", "c"])).toEqual({ a: { x: "1" }, c: { z: "3" } });
    expect(pickMessages(all, [])).toEqual({});
  });
});

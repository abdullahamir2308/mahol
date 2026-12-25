import { describe, expect, it } from "vitest";
import { DEFAULT_NEXT_PATH, safeNextPath } from "./next-path";

describe("safeNextPath", () => {
  it.each([
    ["/p/3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e", "/p/3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e"],
    ["/discover?city=lahore#top", "/discover?city=lahore#top"],
    ["/plans", "/plans"],
    ["/", "/"],
    ["/p/abc/../def", "/p/def"],
    ["/sign-in-help", "/sign-in-help"],
  ])("keeps the relative path %j", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    undefined,
    null,
    42,
    ["/plans"],
    "",
    "plans",
    "https://evil.example/p/1",
    "http:/evil.example",
    "javascript:alert(1)",
    "//evil.example",
    "///evil.example",
    "/\\evil.example",
    "/\\/evil.example",
    "\\\\evil.example",
    "/.//evil.example",
    "/a/..//evil.example",
    "/p/1\n",
    "/p/1\t",
    " /plans",
    "/" + "a".repeat(2048),
  ])("rejects %j", (input) => {
    expect(safeNextPath(input)).toBe(DEFAULT_NEXT_PATH);
  });

  it.each([
    "/sign-in",
    "/onboarding",
    "/auth/continue",
    "/onboarding/",
    "/sign-in#x",
    "/consent",
    "/account-status",
  ])("never returns to the auth page %j (no loops)", (input) => {
    expect(safeNextPath(input)).toBe(DEFAULT_NEXT_PATH);
  });

  it.each([
    ["/onboarding?next=%2Fp%2F1", "/p/1"],
    ["/sign-in?next=/plans", "/plans"],
    ["/consent?next=%2Fp%2F7", "/p/7"],
    ["/account-status?next=https://evil.example", DEFAULT_NEXT_PATH],
    ["/sign-in?next=%2Fonboarding%3Fnext%3D%252Fp%252F9", "/p/9"],
    ["/onboarding?next=https://evil.example", DEFAULT_NEXT_PATH],
    ["/onboarding?next=//evil.example", DEFAULT_NEXT_PATH],
  ])("unwraps an auth page's own next: %j -> %j", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it("stops unwrapping after a few levels", () => {
    let path = "/plans";
    for (let i = 0; i < 6; i++) path = `/sign-in?next=${encodeURIComponent(path)}`;
    expect(safeNextPath(path)).toBe(DEFAULT_NEXT_PATH);
  });

  it("uses the given fallback", () => {
    expect(safeNextPath("//evil.example", "/")).toBe("/");
  });

  it("keeps encoded slashes encoded (they stay a path, not a host)", () => {
    expect(safeNextPath("/%2F%2Fevil.example")).toBe("/%2F%2Fevil.example");
    expect(safeNextPath("/%0A/x")).toBe("/%0A/x");
    // An encoded backslash stays encoded: browsers never turn it into a host.
    expect(safeNextPath("/%5Cevil")).toBe("/%5Cevil");
    expect(safeNextPath("/%5Cevil")).not.toMatch(/^\/\\/);
  });
});

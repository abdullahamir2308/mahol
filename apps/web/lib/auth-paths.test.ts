import { readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  continuePath,
  isOnboardingPath,
  isPublicPath,
  LEGAL_PATHS,
  SELF_GUARDING_API_ROUTES,
  onboardingPath,
  signInPath,
} from "./auth-paths";
import { isProfileOnboarded } from "./auth-profile";

const PLAN = "/p/3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";

describe("auth paths", () => {
  it("encodes a safe next", () => {
    expect(signInPath(PLAN)).toBe(`/sign-in?next=${encodeURIComponent(PLAN)}`);
    expect(onboardingPath("/plans?tab=going")).toBe("/onboarding?next=%2Fplans%3Ftab%3Dgoing");
    expect(continuePath(PLAN)).toBe(`/auth/continue?next=${encodeURIComponent(PLAN)}`);
  });

  it("drops missing, default and unsafe next values", () => {
    expect(signInPath()).toBe("/sign-in");
    expect(signInPath(null)).toBe("/sign-in");
    expect(signInPath("/discover")).toBe("/sign-in");
    expect(signInPath("https://evil.example")).toBe("/sign-in");
    expect(signInPath("//evil.example/p/1")).toBe("/sign-in");
  });

  it("keeps the deep link when wrapping an auth page", () => {
    expect(signInPath(`/onboarding?next=${encodeURIComponent(PLAN)}`)).toBe(signInPath(PLAN));
  });

  it.each([
    "/",
    "/sign-in",
    "/terms",
    "/privacy",
    "/guidelines",
    `${PLAN}`,
    "/auth/continue",
    "/auth/sign-out",
    "/auth/otp",
    `/share/${"a".repeat(43)}`,
    "/api/og",
    "/api/health",
  ])("%s is public", (path) => expect(isPublicPath(path)).toBe(true));

  it.each([
    "/discover",
    "/plans",
    "/create",
    "/notifications",
    "/profile",
    "/onboarding",
    "/p",
    "/admin",
    "/share",
    "/settings/safety",
    "/verify",
    // Only the three legal pages are public, not look-alikes or sub-paths.
    "/terms/",
    "/terms/extra",
    "/privacy-policy",
    "/guidelines/x",
    "/legal",
  ])("%s needs a session", (path) => expect(isPublicPath(path)).toBe(false));

  it("recognises the onboarding route", () => {
    expect(isOnboardingPath("/onboarding")).toBe(true);
    expect(isOnboardingPath("/onboarding/step")).toBe(true);
    expect(isOnboardingPath("/onboardingx")).toBe(false);
  });
});

describe("isProfileOnboarded", () => {
  const done = {
    first_name: "Ayesha",
    last_initial: "K",
    gender: "female" as const,
    is_18_confirmed: true,
    city_id: "c",
  };

  it("needs every onboarding field", () => {
    expect(isProfileOnboarded(done)).toBe(true);
    expect(isProfileOnboarded(null)).toBe(false);
    expect(isProfileOnboarded({ ...done, first_name: null })).toBe(false);
    expect(isProfileOnboarded({ ...done, last_initial: null })).toBe(false);
    expect(isProfileOnboarded({ ...done, gender: null })).toBe(false);
    expect(isProfileOnboarded({ ...done, is_18_confirmed: false })).toBe(false);
    expect(isProfileOnboarded({ ...done, city_id: null })).toBe(false);
  });
});

describe("legal pages are public", () => {
  const legalDir = join(dirname(fileURLToPath(import.meta.url)), "../app/(legal)");
  const pages = (readdirSync(legalDir, { recursive: true }) as string[])
    .filter((file) => /(^|[\\/])page\.tsx?$/.test(file))
    .map((file) => "/" + dirname(file).split(sep).join("/"));

  it("finds the legal pages", () => {
    expect(pages.sort()).toEqual(["/guidelines", "/privacy", "/terms"]);
  });

  it.each(pages)("%s is listed in LEGAL_PATHS and opens signed out", (route) => {
    expect(Object.values(LEGAL_PATHS)).toContain(route);
    expect(isPublicPath(route)).toBe(true);
  });

  it("lists nothing that has no page", () => {
    expect(Object.values(LEGAL_PATHS).sort()).toEqual(pages.sort());
  });
});

describe("/api routes are public, so each one must guard itself", () => {
  const apiDir = join(dirname(fileURLToPath(import.meta.url)), "../app/api");
  const routes = (readdirSync(apiDir, { recursive: true }) as string[])
    .filter((file) => /(^|[\\/])route\.tsx?$/.test(file))
    .map((file) => "/api/" + relative(".", dirname(file)).split(sep).join("/"));

  it("finds the route handlers", () => {
    expect(routes).toContain("/api/health");
  });

  it.each(routes)("%s is on the self-guarding allowlist", (route) => {
    const allowed = SELF_GUARDING_API_ROUTES.some((entry) =>
      entry.endsWith("/*") ? route.startsWith(entry.slice(0, -1)) : route === entry,
    );
    expect(allowed, `${route}: add it to SELF_GUARDING_API_ROUTES once it guards itself`).toBe(
      true,
    );
  });
});

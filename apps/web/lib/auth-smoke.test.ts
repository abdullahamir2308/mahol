import { describe, expect, it } from "vitest";
import { SMOKE_HEADER, SMOKE_SECRET_MIN_LENGTH, smokeBypassAllowed } from "./auth-smoke";

const SECRET = "s".repeat(SMOKE_SECRET_MIN_LENGTH) + "-staging-smoke";
const STAGING = { APP_ENV: "staging", SMOKE_BYPASS_SECRET: SECRET };

describe("smokeBypassAllowed", () => {
  it("uses the x-mahol-smoke header", () => {
    expect(SMOKE_HEADER).toBe("x-mahol-smoke");
  });

  it("honours the right secret on staging", () => {
    expect(smokeBypassAllowed(SECRET, STAGING)).toBe(true);
  });

  it("refuses a missing, wrong, truncated or padded header", () => {
    expect(smokeBypassAllowed(null, STAGING)).toBe(false);
    expect(smokeBypassAllowed(undefined, STAGING)).toBe(false);
    expect(smokeBypassAllowed("", STAGING)).toBe(false);
    expect(smokeBypassAllowed("x".repeat(SECRET.length), STAGING)).toBe(false);
    expect(smokeBypassAllowed(SECRET.slice(0, -1), STAGING)).toBe(false);
    expect(smokeBypassAllowed(`${SECRET} `, STAGING)).toBe(false);
  });

  it("refuses when the configured secret is missing or shorter than 32 characters", () => {
    const short = "a".repeat(SMOKE_SECRET_MIN_LENGTH - 1);
    expect(smokeBypassAllowed(short, { APP_ENV: "staging", SMOKE_BYPASS_SECRET: short })).toBe(
      false,
    );
    expect(smokeBypassAllowed("", { APP_ENV: "staging", SMOKE_BYPASS_SECRET: "" })).toBe(false);
    expect(smokeBypassAllowed(SECRET, { APP_ENV: "staging" })).toBe(false);
  });

  it("is ignored on production and every other environment, even with the right secret", () => {
    for (const env of [
      { APP_ENV: "production" },
      { APP_ENV: "development" },
      { APP_ENV: "test" },
      { APP_ENV: "Staging" },
      { APP_ENV: " staging" },
      { APP_ENV: "" },
      {},
      // Only the runtime APP_ENV counts, never the build-time public value.
      { NEXT_PUBLIC_APP_ENV: "staging" },
      { APP_ENV: "production", NEXT_PUBLIC_APP_ENV: "staging" },
      { VERCEL: "1" },
    ]) {
      expect(smokeBypassAllowed(SECRET, { ...env, SMOKE_BYPASS_SECRET: SECRET })).toBe(false);
    }
  });
});

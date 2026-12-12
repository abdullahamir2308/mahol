import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const posthog = vi.hoisted(() => ({
  constructed: vi.fn(),
  isFeatureEnabled: vi.fn(),
}));

vi.mock("posthog-node", () => ({
  PostHog: class {
    constructor(...args: unknown[]) {
      posthog.constructed(...args);
    }
    isFeatureEnabled(...args: unknown[]) {
      return posthog.isFeatureEnabled(...args);
    }
  },
}));

import { resetPostHogServerForTests } from "../analytics/server";
import { setLogSink } from "../log/logger";
import { FLAG_DEFAULTS, FLAG_NAMES, isFeatureEnabled, readFlagOverrides } from "./index";

const UUID = "123e4567-e89b-12d3-a456-426614174000";
let restoreSink: () => void;

beforeEach(() => {
  resetPostHogServerForTests();
  restoreSink = setLogSink(() => undefined);
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "");
  vi.stubEnv("FLAG_OVERRIDES", "");
  vi.stubEnv("APP_ENV", "");
  vi.stubEnv("VERCEL_ENV", "");
});
afterEach(() => {
  restoreSink();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("defaults", () => {
  it("define public_signup, and it is closed (false)", () => {
    expect(FLAG_NAMES).toContain("public_signup");
    expect(FLAG_DEFAULTS.public_signup).toBe(false);
  });

  it("are returned when PostHog is not configured, without touching the network", async () => {
    await expect(isFeatureEnabled("public_signup", UUID)).resolves.toBe(false);
    expect(posthog.constructed).not.toHaveBeenCalled();
    expect(posthog.isFeatureEnabled).not.toHaveBeenCalled();
  });
});

describe("with PostHog configured", () => {
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test_key"));

  it("returns what PostHog says", async () => {
    posthog.isFeatureEnabled.mockResolvedValue(true);
    await expect(isFeatureEnabled("public_signup", UUID)).resolves.toBe(true);
    expect(posthog.isFeatureEnabled).toHaveBeenCalledWith("public_signup", UUID, {
      personProperties: {},
    });
  });

  it("passes only safe targeting properties (for example a city slug)", async () => {
    posthog.isFeatureEnabled.mockResolvedValue(true);
    await isFeatureEnabled("public_signup", UUID, {
      properties: { city: "lahore", phone: "+923001234567" },
    });
    expect(posthog.isFeatureEnabled).toHaveBeenCalledWith("public_signup", UUID, {
      personProperties: { city: "lahore" },
    });
  });

  it("can skip the flag-called event (gate checks)", async () => {
    posthog.isFeatureEnabled.mockResolvedValue(true);
    await isFeatureEnabled("public_signup", UUID, {
      properties: { city: "lahore", phone: "+923001234567" },
      sendEvents: false,
    });
    expect(posthog.isFeatureEnabled).toHaveBeenCalledWith("public_signup", UUID, {
      personProperties: { city: "lahore" },
      sendFeatureFlagEvents: false,
    });
  });

  it("falls back to the default when PostHog does not know the flag", async () => {
    posthog.isFeatureEnabled.mockResolvedValue(undefined);
    await expect(isFeatureEnabled("public_signup", UUID)).resolves.toBe(false);
  });

  it("falls back to the default when PostHog throws", async () => {
    posthog.isFeatureEnabled.mockRejectedValue(new Error("502"));
    await expect(isFeatureEnabled("public_signup", UUID)).resolves.toBe(false);
  });

  it("falls back to the default when PostHog is too slow", async () => {
    vi.useFakeTimers();
    posthog.isFeatureEnabled.mockReturnValue(new Promise(() => undefined)); // never answers
    const pending = isFeatureEnabled("public_signup", UUID);
    await vi.advanceTimersByTimeAsync(2500);
    await expect(pending).resolves.toBe(false);
  });

  it("falls back to the default instead of sending PII as the distinct id", async () => {
    await expect(isFeatureEnabled("public_signup", "+923001234567")).resolves.toBe(false);
    expect(posthog.isFeatureEnabled).not.toHaveBeenCalled();
  });
});

describe("FLAG_OVERRIDES (local dev, CI, e2e)", () => {
  it("opens a flag when PostHog is not configured", async () => {
    vi.stubEnv("FLAG_OVERRIDES", '{"public_signup":true}');
    await expect(isFeatureEnabled("public_signup", UUID)).resolves.toBe(true);
  });

  it("wins over PostHog outside production", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test_key");
    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("FLAG_OVERRIDES", '{"public_signup":true}');
    await expect(isFeatureEnabled("public_signup", UUID)).resolves.toBe(true);
    expect(posthog.isFeatureEnabled).not.toHaveBeenCalled();
  });

  it("is ignored in production, so it can never open a flag there", async () => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("FLAG_OVERRIDES", '{"public_signup":true}');
    await expect(isFeatureEnabled("public_signup", UUID)).resolves.toBe(false);
    expect(
      readFlagOverrides({ APP_ENV: "production", FLAG_OVERRIDES: '{"public_signup":true}' }),
    ).toEqual({});
    expect(
      readFlagOverrides({ VERCEL_ENV: "production", FLAG_OVERRIDES: '{"public_signup":true}' }),
    ).toEqual({});
  });

  it("ignores bad JSON, non-objects, unknown flags and non-boolean values", () => {
    expect(readFlagOverrides({ FLAG_OVERRIDES: "not json" })).toEqual({});
    expect(readFlagOverrides({ FLAG_OVERRIDES: "[true]" })).toEqual({});
    expect(readFlagOverrides({ FLAG_OVERRIDES: "true" })).toEqual({});
    expect(readFlagOverrides({ FLAG_OVERRIDES: '{"nope":true,"public_signup":"yes"}' })).toEqual(
      {},
    );
    expect(readFlagOverrides({})).toEqual({});
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const posthog = vi.hoisted(() => ({ captureImmediate: vi.fn() }));
vi.mock("posthog-node", () => ({
  PostHog: class {
    captureImmediate(message: unknown) {
      return posthog.captureImmediate(message);
    }
  },
}));
vi.mock("@sentry/nextjs", () => ({ getIsolationScope: () => ({ setTag: vi.fn() }) }));

import { resetPostHogServerForTests } from "@/lib/analytics/server";
import { setLogSink } from "@/lib/log/logger";
import { debugRoutesEnabled } from "./guard";
import { GET as analyticsTest } from "./analytics-test/route";
import { GET as sentryTest } from "./sentry-test/route";

const request = () => new Request("https://mahol.test/api/debug/x");
let restoreSink: () => void;

beforeEach(() => {
  resetPostHogServerForTests();
  restoreSink = setLogSink(() => undefined);
  for (const name of ["ENABLE_DEBUG_ROUTES", "APP_ENV", "VERCEL_ENV", "NEXT_PUBLIC_POSTHOG_KEY"]) {
    vi.stubEnv(name, "");
  }
});
afterEach(() => {
  restoreSink();
  vi.unstubAllEnvs();
});

describe("debugRoutesEnabled", () => {
  it("is off unless ENABLE_DEBUG_ROUTES is exactly true", () => {
    expect(debugRoutesEnabled({})).toBe(false);
    for (const value of ["1", "TRUE", "yes", "false", ""]) {
      expect(debugRoutesEnabled({ ENABLE_DEBUG_ROUTES: value })).toBe(false);
    }
    expect(debugRoutesEnabled({ ENABLE_DEBUG_ROUTES: "true" })).toBe(true);
    expect(debugRoutesEnabled({ ENABLE_DEBUG_ROUTES: "true", APP_ENV: "staging" })).toBe(true);
  });

  it("is never on in production, whatever ENABLE_DEBUG_ROUTES says", () => {
    expect(debugRoutesEnabled({ ENABLE_DEBUG_ROUTES: "true", APP_ENV: "production" })).toBe(false);
    expect(debugRoutesEnabled({ ENABLE_DEBUG_ROUTES: "true", VERCEL_ENV: "production" })).toBe(
      false,
    );
  });
});

describe("GET /api/debug/sentry-test", () => {
  it("answers 404 and throws nothing when debug routes are off", async () => {
    const response = await sentryTest(request());
    expect(response.status).toBe(404);
  });

  it("throws when enabled outside production", async () => {
    vi.stubEnv("ENABLE_DEBUG_ROUTES", "true");
    vi.stubEnv("APP_ENV", "staging");
    await expect(sentryTest(request())).rejects.toThrow(/Sentry test error/);
  });

  it("answers 404 in production even when enabled", async () => {
    vi.stubEnv("ENABLE_DEBUG_ROUTES", "true");
    vi.stubEnv("APP_ENV", "production");
    const response = await sentryTest(request());
    expect(response.status).toBe(404);
  });
});

describe("GET /api/debug/analytics-test", () => {
  it("answers 404 and sends nothing when debug routes are off", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test_key");
    const response = await analyticsTest(request());
    expect(response.status).toBe(404);
    expect(posthog.captureImmediate).not.toHaveBeenCalled();
  });

  it("sends one plan_created event when enabled", async () => {
    vi.stubEnv("ENABLE_DEBUG_ROUTES", "true");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test_key");
    posthog.captureImmediate.mockResolvedValue(undefined);
    const response = await analyticsTest(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: "plan_created" });
    expect(posthog.captureImmediate).toHaveBeenCalledWith({
      distinctId: "debug-observability-check",
      event: "plan_created",
      properties: {},
    });
  });

  it("is a harmless no-op when PostHog is not configured", async () => {
    vi.stubEnv("ENABLE_DEBUG_ROUTES", "true");
    const response = await analyticsTest(request());
    expect(response.status).toBe(200);
    expect(posthog.captureImmediate).not.toHaveBeenCalled();
  });

  it("answers 404 in production even when enabled", async () => {
    vi.stubEnv("ENABLE_DEBUG_ROUTES", "true");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test_key");
    const response = await analyticsTest(request());
    expect(response.status).toBe(404);
    expect(posthog.captureImmediate).not.toHaveBeenCalled();
  });
});

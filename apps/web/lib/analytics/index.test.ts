import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const posthog = vi.hoisted(() => ({
  init: vi.fn(),
  capture: vi.fn(),
  identify: vi.fn(),
  reset: vi.fn(),
  loaded: vi.fn(),
}));

// Counts how often the library is even loaded: with no key it must never be.
vi.mock("posthog-js", () => {
  posthog.loaded();
  return { default: posthog };
});

const UUID = "123e4567-e89b-12d3-a456-426614174000";

async function loadModule() {
  vi.resetModules();
  return import("./index");
}

/** Lets the lazy `import("posthog-js").then(...)` chain finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.stubGlobal("window", {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("browser analytics without a key", () => {
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", ""));

  it("is disabled and never loads or calls PostHog", async () => {
    const analytics = await loadModule();
    expect(analytics.isAnalyticsEnabled()).toBe(false);
    analytics.track("plan_created");
    analytics.track("plan_shared", { channel: "whatsapp" });
    analytics.identify(UUID);
    analytics.resetAnalytics();
    await settle();
    expect(posthog.loaded).not.toHaveBeenCalled();
    expect(posthog.init).not.toHaveBeenCalled();
    expect(posthog.capture).not.toHaveBeenCalled();
    expect(posthog.identify).not.toHaveBeenCalled();
  });
});

describe("browser analytics with a key", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test_key");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "");
  });

  it("initialises once with replay and autocapture off, then captures sanitised events", async () => {
    const analytics = await loadModule();
    expect(analytics.isAnalyticsEnabled()).toBe(true);

    analytics.track("plan_shared", {
      channel: "whatsapp",
      ...({ phone: "+923001234567", note: "call me" } as object),
    } as { channel: "whatsapp" });
    analytics.track("plan_created");
    await settle();

    expect(posthog.init).toHaveBeenCalledTimes(1);
    const [key, options] = posthog.init.mock.calls[0]!;
    expect(key).toBe("phc_test_key");
    expect(options).toMatchObject({
      api_host: "https://us.i.posthog.com",
      disable_session_recording: true,
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      disable_surveys: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      person_profiles: "identified_only",
    });
    expect(posthog.capture).toHaveBeenNthCalledWith(1, "plan_shared", { channel: "whatsapp" });
    expect(posthog.capture).toHaveBeenNthCalledWith(2, "plan_created", {});
    expect(JSON.stringify(posthog.capture.mock.calls)).not.toContain("923001234567");
  });

  it("scrubs sensitive data from the URLs PostHog adds on its own", async () => {
    const analytics = await loadModule();
    analytics.track("plan_created");
    await settle();
    const { sanitize_properties } = posthog.init.mock.calls[0]![1] as {
      sanitize_properties: (properties: Record<string, unknown>) => Record<string, unknown>;
    };
    const clean = sanitize_properties({
      $current_url: "https://mahol.test/sign-in?phone=%2B923001234567&x=1",
      $referrer: "https://mahol.test/?email=ali@example.com",
      other: "kept",
    });
    expect(JSON.stringify(clean)).not.toMatch(/923001234567|ali@example/);
    expect(clean.other).toBe("kept");
  });

  it("identifies only with a safe id and resets on sign-out", async () => {
    const analytics = await loadModule();
    analytics.identify("+923001234567");
    analytics.identify(UUID);
    analytics.resetAnalytics();
    await settle();
    expect(posthog.identify).toHaveBeenCalledTimes(1);
    expect(posthog.identify).toHaveBeenCalledWith(UUID);
    expect(posthog.reset).toHaveBeenCalledTimes(1);
  });

  it("never throws when PostHog fails to load or capture", async () => {
    posthog.capture.mockImplementationOnce(() => {
      throw new Error("blocked by an ad blocker");
    });
    const analytics = await loadModule();
    expect(() => analytics.track("plan_created")).not.toThrow();
    await settle();
  });

  it("does nothing on the server (no window)", async () => {
    vi.unstubAllGlobals();
    const analytics = await loadModule();
    analytics.track("plan_created");
    await settle();
    expect(posthog.init).not.toHaveBeenCalled();
  });

  it("warns in development when it drops a property", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const analytics = await loadModule();
    analytics.track("plan_shared", { channel: "whatsapp", phone: "x" } as { channel: "whatsapp" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("dropped properties phone"));
    await settle();
  });
});

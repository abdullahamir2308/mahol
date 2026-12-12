import { afterEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({
  loaded: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => {
  sentry.loaded();
  return { captureException: sentry.captureException, init: vi.fn() };
});

async function load() {
  vi.resetModules();
  return import("./log-client");
}

afterEach(() => vi.unstubAllEnvs());

describe("reportError", () => {
  it("does nothing, and loads nothing, without a DSN", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    const { reportError } = await load();
    reportError(new Error("boom"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sentry.loaded).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it("does nothing for a blank DSN", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "   ");
    const { reportError } = await load();
    reportError(new Error("boom"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it("sends the error to Sentry when a DSN is configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://public@o0.ingest.sentry.test/1");
    const { reportError } = await load();
    const error = new Error("render failed");
    reportError(error);
    await vi.waitFor(() => expect(sentry.captureException).toHaveBeenCalledWith(error));
  });

  it("never throws, even when the SDK cannot be loaded", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://public@o0.ingest.sentry.test/1");
    vi.resetModules();
    vi.doMock("@sentry/nextjs", () => {
      throw new Error("blocked");
    });
    try {
      const { reportError } = await import("./log-client");
      expect(() => reportError(new Error("boom"))).not.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      vi.doMock("@sentry/nextjs", () => {
        sentry.loaded();
        return { captureException: sentry.captureException, init: vi.fn() };
      });
    }
  });
});

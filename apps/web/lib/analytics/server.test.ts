import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const posthog = vi.hoisted(() => ({
  constructed: vi.fn(),
  captureImmediate: vi.fn(),
}));

vi.mock("posthog-node", () => ({
  PostHog: class {
    constructor(...args: unknown[]) {
      posthog.constructed(...args);
    }
    captureImmediate(message: unknown) {
      return posthog.captureImmediate(message);
    }
  },
}));

import { setLogSink } from "../log/logger";
import { getPostHogServer, resetPostHogServerForTests, trackServer } from "./server";

const UUID = "123e4567-e89b-12d3-a456-426614174000";
let logs: Record<string, unknown>[];
let restoreSink: () => void;

beforeEach(() => {
  resetPostHogServerForTests();
  posthog.captureImmediate.mockResolvedValue(undefined);
  logs = [];
  restoreSink = setLogSink((_level, line) =>
    logs.push(JSON.parse(line) as Record<string, unknown>),
  );
});
afterEach(() => {
  restoreSink();
  vi.unstubAllEnvs();
});

describe("without NEXT_PUBLIC_POSTHOG_KEY", () => {
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", ""));

  it("creates no client and sends nothing", async () => {
    expect(getPostHogServer()).toBeNull();
    await expect(trackServer(UUID, "plan_created")).resolves.toBeUndefined();
    expect(posthog.constructed).not.toHaveBeenCalled();
    expect(posthog.captureImmediate).not.toHaveBeenCalled();
  });
});

describe("with a key", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test_key");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://eu.i.posthog.com/");
  });

  it("builds one shared client for serverless use", () => {
    const first = getPostHogServer();
    expect(getPostHogServer()).toBe(first);
    expect(posthog.constructed).toHaveBeenCalledTimes(1);
    expect(posthog.constructed).toHaveBeenCalledWith(
      "phc_test_key",
      expect.objectContaining({
        host: "https://eu.i.posthog.com",
        flushAt: 1,
        flushInterval: 0,
        disableGeoip: true,
      }),
    );
  });

  it("sends the event with the user id and only allowed properties", async () => {
    await trackServer(UUID, "plan_shared", {
      channel: "whatsapp",
      // Forced past the types on purpose: the runtime strip must still remove it.
      ...({ phone: "+923001234567" } as object),
    } as { channel: "whatsapp" });

    expect(posthog.captureImmediate).toHaveBeenCalledTimes(1);
    expect(posthog.captureImmediate).toHaveBeenCalledWith({
      distinctId: UUID,
      event: "plan_shared",
      properties: { channel: "whatsapp" },
    });
    expect(JSON.stringify(posthog.captureImmediate.mock.calls)).not.toContain("923001234567");
    expect(logs[0]).toMatchObject({ msg: "analytics properties dropped", dropped: ["phone"] });
  });

  it("sends events without properties", async () => {
    await trackServer(UUID, "plan_created");
    expect(posthog.captureImmediate).toHaveBeenCalledWith({
      distinctId: UUID,
      event: "plan_created",
      properties: {},
    });
  });

  it("refuses to use PII as the distinct id", async () => {
    await trackServer("+923001234567", "plan_created");
    expect(posthog.captureImmediate).not.toHaveBeenCalled();
    expect(logs[0]).toMatchObject({ msg: "analytics event skipped: unsafe distinct id" });
    expect(JSON.stringify(logs)).not.toContain("923001234567");
  });

  it("stops waiting after the budget when PostHog hangs, so a request is never stalled", async () => {
    vi.useFakeTimers();
    try {
      posthog.captureImmediate.mockReturnValueOnce(new Promise(() => undefined));
      const pending = trackServer(UUID, "plan_created");
      await vi.advanceTimersByTimeAsync(2500);
      await expect(pending).resolves.toBeUndefined();
      expect(logs[0]).toMatchObject({ level: "warn", msg: "analytics event timed out" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("never throws when PostHog fails", async () => {
    posthog.captureImmediate.mockRejectedValueOnce(new Error("network down"));
    await expect(trackServer(UUID, "plan_created")).resolves.toBeUndefined();
    expect(logs[0]).toMatchObject({ level: "warn", msg: "analytics event failed" });
  });
});

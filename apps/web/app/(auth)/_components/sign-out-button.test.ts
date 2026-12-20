import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/analytics", () => ({ resetAnalytics: vi.fn() }));

const { cleanUpPushBeforeSignOut } = await import("./sign-out-button");

afterEach(() => vi.useRealTimers());

describe("cleanUpPushBeforeSignOut", () => {
  it("runs disablePush before sign-out continues", async () => {
    const run = vi.fn(async () => undefined);
    await cleanUpPushBeforeSignOut(1000, async () => ({ run }));
    expect(run).toHaveBeenCalledOnce();
  });

  it("never blocks sign-out for longer than the timeout", async () => {
    vi.useFakeTimers();
    const pending = cleanUpPushBeforeSignOut(2500, async () => ({
      run: () => new Promise<void>(() => {}),
    }));
    await vi.advanceTimersByTimeAsync(2500);
    await expect(pending).resolves.toBeUndefined();
  });

  it("swallows failures (offline, no service worker)", async () => {
    await expect(
      cleanUpPushBeforeSignOut(1000, async () => ({
        run: () => Promise.reject(new Error("offline")),
      })),
    ).resolves.toBeUndefined();
    await expect(
      cleanUpPushBeforeSignOut(1000, () => Promise.reject(new Error("chunk load failed"))),
    ).resolves.toBeUndefined();
  });
});

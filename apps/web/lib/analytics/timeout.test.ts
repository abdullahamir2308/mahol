import { afterEach, describe, expect, it, vi } from "vitest";
import { withTimeout } from "./timeout";

afterEach(() => vi.useRealTimers());

describe("withTimeout", () => {
  it("returns the value when the promise settles in time", async () => {
    await expect(withTimeout(Promise.resolve(42), 1000)).resolves.toBe(42);
  });

  it("resolves undefined when the promise is too slow", async () => {
    vi.useFakeTimers();
    const pending = withTimeout(new Promise<number>(() => undefined), 2000);
    await vi.advanceTimersByTimeAsync(2001);
    await expect(pending).resolves.toBeUndefined();
  });

  it("propagates rejections that happen in time", async () => {
    await expect(withTimeout(Promise.reject(new Error("boom")), 1000)).rejects.toThrow("boom");
  });

  it("leaves no timer behind", async () => {
    vi.useFakeTimers();
    await withTimeout(Promise.resolve(1), 1000);
    expect(vi.getTimerCount()).toBe(0);
  });
});

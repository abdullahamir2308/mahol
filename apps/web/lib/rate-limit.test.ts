import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./rate-limit";

describe("createRateLimiter", () => {
  it("allows `limit` hits per window per key, then refuses until the window slides", () => {
    const limiter = createRateLimiter(3, 1000);
    expect([0, 10, 20, 30].map((t) => limiter.take("a", t))).toEqual([true, true, true, false]);
    expect(limiter.take("b", 30)).toBe(true);
    expect(limiter.take("a", 1001)).toBe(true);
  });

  it("forgets the least recently used key beyond maxKeys", () => {
    const limiter = createRateLimiter(1, 1000, 2);
    limiter.take("a", 0);
    limiter.take("b", 0);
    limiter.take("c", 0);
    expect(limiter.take("a", 1)).toBe(true);
    expect(limiter.take("c", 1)).toBe(false);
  });
});

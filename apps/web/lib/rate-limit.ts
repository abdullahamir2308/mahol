/**
 * A small in-memory sliding-window limiter for server actions. Best effort: each server instance
 * keeps its own window (no shared store yet), which is enough to blunt a script hammering an
 * action from one session. Storage RLS and bucket limits stay the real guard.
 */
export interface RateLimiter {
  /** Records one hit for `key` and returns false when the key is over the limit. */
  take(key: string, now?: number): boolean;
}

export function createRateLimiter(limit: number, windowMs: number, maxKeys = 10_000): RateLimiter {
  const hits = new Map<string, number[]>();
  return {
    take(key, now = Date.now()) {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.delete(key); // re-insert so the Map's order is least recently used first
      hits.set(key, recent);
      if (hits.size > maxKeys) hits.delete(hits.keys().next().value!);
      return true;
    },
  };
}

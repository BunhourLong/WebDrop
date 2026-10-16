/**
 * Sliding-window rate limit per key: at most `limit` hits in any `windowMs`.
 * In memory, like the store; one process only.
 */
export interface RateLimiter {
  /** Records a hit for `key`. False (and not recorded) when over the limit. */
  take(key: string, now?: number): boolean;
  /** Drops `key`'s hits, e.g. when its socket disconnects. */
  forget(key: string): void;
}

export function createRateLimiter(
  limit: number,
  windowMs: number,
): RateLimiter {
  const hits = new Map<string, number[]>();
  return {
    take(key, now = Date.now()) {
      const recent = (hits.get(key) ?? []).filter((t) => t > now - windowMs);
      const allowed = recent.length < limit;
      if (allowed) recent.push(now);
      hits.set(key, recent);
      return allowed;
    },
    forget(key) {
      hits.delete(key);
    },
  };
}

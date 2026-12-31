export type Limit = { max: number; windowMs: number };

export type Limiter = ReturnType<typeof createLimiter>;

/** Counts failed attempts per key (an IP address) in a sliding window, in memory. */
export function createLimiter({ max: usualMax, windowMs }: Limit, now: () => number) {
  const failures = new Map<string, number[]>();

  function recent(key: string): number[] {
    const since = now() - windowMs;
    const times = (failures.get(key) ?? []).filter((time) => time > since);
    if (times.length > 0) failures.set(key, times);
    else failures.delete(key);
    return times;
  }

  return {
    /** Seconds to wait before the next attempt; 0 means it is allowed now. */
    retryAfter(key: string, max = usualMax): number {
      const times = recent(key);
      const oldest = times[times.length - max];
      return oldest === undefined ? 0 : Math.ceil((oldest + windowMs - now()) / 1000);
    },
    /** The attempt was right after all: none of the ones before counts any more. */
    clear(key: string) {
      failures.delete(key);
    },
    fail(key: string) {
      failures.set(key, [...recent(key), now()]);
      // Forget addresses that stopped trying, so the map cannot grow without end.
      if (failures.size > 1000) for (const other of [...failures.keys()]) recent(other);
    },
  };
}

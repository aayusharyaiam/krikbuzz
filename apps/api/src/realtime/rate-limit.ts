export interface LimitResult {
  allowed: boolean;
  retryAfterMs: number;
  remaining: number;
}

/**
 * In-process sliding-window limiter (5 messages / 10 seconds for chat).
 * Each API instance enforces its own window; with Redis configured the
 * limiter would move to a sorted set, but the single-instance default keeps
 * the demo zero-dependency. See docs/ARCHITECTURE.md ("100,000 fans").
 */
export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  check(key: string, now = Date.now()): LimitResult {
    const cutoff = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((timestamp) => timestamp > cutoff);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      const oldest = recent[0]!;
      return { allowed: false, retryAfterMs: Math.max(0, oldest + this.windowMs - now), remaining: 0 };
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.prune(now);
    return { allowed: true, retryAfterMs: 0, remaining: this.max - recent.length };
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  private prune(now: number): void {
    const cutoff = now - this.windowMs;
    for (const [key, timestamps] of this.hits) {
      if (timestamps.length === 0 || timestamps[timestamps.length - 1]! <= cutoff) {
        this.hits.delete(key);
      }
    }
  }
}

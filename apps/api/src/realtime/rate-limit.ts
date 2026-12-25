import { randomUUID } from "node:crypto";
import type { RedisLike } from "./bus.js";

export interface LimitResult {
  allowed: boolean;
  retryAfterMs: number;
  remaining: number;
}

export interface RateLimiter {
  check(key: string): LimitResult | Promise<LimitResult>;
}

/** In-process sliding window. Exact for one instance. */
export class SlidingWindowLimiter implements RateLimiter {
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

  /** Milliseconds until `key` is allowed again, without counting a hit. */
  blockedFor(key: string, now = Date.now()): number {
    const recent = (this.hits.get(key) ?? []).filter((timestamp) => timestamp > now - this.windowMs);
    return recent.length >= this.max ? recent[0]! + this.windowMs - now : 0;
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

/** Trim, count and add in one step, so parallel requests cannot slip past the limit. */
const WINDOW_SCRIPT = `
local now = redis.call('TIME')
local ms = now[1] * 1000 + math.floor(now[2] / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ms - ARGV[1])
local count = redis.call('ZCARD', KEYS[1])
if count >= tonumber(ARGV[2]) then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return {0, oldest[2] + ARGV[1] - ms, 0}
end
redis.call('ZADD', KEYS[1], ms, ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[1])
return {1, 0, ARGV[2] - count - 1}
`;

/**
 * The same window shared by every instance through Redis, so a fan cannot get
 * a fresh allowance by reconnecting elsewhere. Uses the in-process window
 * while Redis is unreachable.
 */
export class RedisWindowLimiter implements RateLimiter {
  private readonly local: SlidingWindowLimiter;

  constructor(
    private readonly redis: RedisLike,
    private readonly max: number,
    private readonly windowMs: number,
  ) {
    this.local = new SlidingWindowLimiter(max, windowMs);
  }

  async check(key: string): Promise<LimitResult> {
    try {
      const [allowed, retryAfterMs, remaining] = (await this.redis.eval(
        WINDOW_SCRIPT,
        1,
        `krikbuzz:rate:${key}`,
        this.windowMs,
        this.max,
        randomUUID(),
      )) as [number, number, number];
      return { allowed: allowed === 1, retryAfterMs: Math.max(0, retryAfterMs), remaining };
    } catch {
      return this.local.check(key);
    }
  }
}

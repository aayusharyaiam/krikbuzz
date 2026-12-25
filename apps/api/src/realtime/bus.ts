import { randomUUID } from "node:crypto";
import type { WsMessage } from "@krikbuzz/shared";

export type MessageHandler = (message: WsMessage) => void;

export interface Bus {
  readonly mode: "memory" | "redis";
  publish(matchId: string, message: WsMessage): void;
  subscribe(matchId: string, handler: MessageHandler): () => void;
  close(): Promise<void>;
}

const CHANNEL_PREFIX = "krikbuzz:match:";

/** Single-process fan-out. Publishing delivers synchronously to local handlers. */
export class MemoryBus implements Bus {
  readonly mode = "memory" as const;
  private readonly handlers = new Map<string, Set<MessageHandler>>();

  publish(matchId: string, message: WsMessage): void {
    const listeners = this.handlers.get(matchId);
    if (!listeners) return;
    for (const handler of listeners) {
      try {
        handler(message);
      } catch (error) {
        console.error("[bus] handler failed", error);
      }
    }
  }

  subscribe(matchId: string, handler: MessageHandler): () => void {
    let set = this.handlers.get(matchId);
    if (!set) {
      set = new Set();
      this.handlers.set(matchId, set);
    }
    set.add(handler);
    return () => {
      const current = this.handlers.get(matchId);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) this.handlers.delete(matchId);
    };
  }

  async close(): Promise<void> {
    this.handlers.clear();
  }
}

export interface RedisLike {
  publish(channel: string, message: string): Promise<number>;
  psubscribe(pattern: string): Promise<unknown>;
  eval(script: string, keyCount: number, ...args: (string | number)[]): Promise<unknown>;
  on(event: string, listener: (...args: never[]) => void): unknown;
  quit(): Promise<unknown>;
  disconnect(): void;
}

/**
 * Redis pub/sub bus for running several API/WS instances behind a load
 * balancer. Local clients are served immediately and the message is also
 * published for the other instances; our own echo is ignored by origin id.
 * If Redis is unreachable we degrade to local fan-out instead of dropping balls.
 */
export class RedisBus implements Bus {
  readonly mode = "redis" as const;
  private readonly instanceId = randomUUID();
  private readonly handlers = new Map<string, Set<MessageHandler>>();
  private lastWarning = 0;

  constructor(
    readonly pub: RedisLike,
    private readonly sub: RedisLike,
  ) {
    this.sub.on("pmessage", (_pattern: string, channel: string, payload: string) => {
      const matchId = channel.slice(CHANNEL_PREFIX.length);
      try {
        const envelope = JSON.parse(payload) as { origin?: string; message?: WsMessage };
        if (!envelope.message || envelope.origin === this.instanceId) return;
        this.dispatchLocal(matchId, envelope.message);
      } catch (error) {
        console.error("[bus] bad redis message", error);
      }
    });
  }

  /**
   * One pattern subscription for the life of the process. Subscribing per match
   * on the first fan's arrival would lose balls published while it was pending.
   */
  async start(): Promise<void> {
    await this.sub.psubscribe(`${CHANNEL_PREFIX}*`);
  }

  private warn(message: string, error: unknown): void {
    if (Date.now() - this.lastWarning < 30_000) return;
    this.lastWarning = Date.now();
    console.error(`[bus] ${message}`, (error as Error).message);
  }

  private dispatchLocal(matchId: string, message: WsMessage): void {
    const listeners = this.handlers.get(matchId);
    if (!listeners) return;
    for (const handler of listeners) {
      try {
        handler(message);
      } catch (error) {
        console.error("[bus] handler failed", error);
      }
    }
  }

  publish(matchId: string, message: WsMessage): void {
    // Serve local sockets first so a Redis hiccup can never delay them.
    this.dispatchLocal(matchId, message);
    const envelope = JSON.stringify({ origin: this.instanceId, message });
    void this.pub.publish(`${CHANNEL_PREFIX}${matchId}`, envelope).catch((error: unknown) => {
      // Fans on other instances recover this ball from the database when the
      // next one shows them a gap.
      this.warn("redis publish failed; served locally only:", error);
    });
  }

  subscribe(matchId: string, handler: MessageHandler): () => void {
    let set = this.handlers.get(matchId);
    if (!set) {
      set = new Set();
      this.handlers.set(matchId, set);
    }
    set.add(handler);
    return () => {
      const current = this.handlers.get(matchId);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.handlers.delete(matchId);
      }
    };
  }

  async close(): Promise<void> {
    this.handlers.clear();
    try {
      await this.pub.quit();
    } catch {
      this.pub.disconnect();
    }
    try {
      await this.sub.quit();
    } catch {
      this.sub.disconnect();
    }
  }
}

/**
 * With REDIS_URL set we always return a RedisBus, even if Redis is down at
 * boot: ioredis keeps reconnecting and re-subscribes by itself, so an instance
 * that started during an outage still joins the others afterwards.
 */
export async function createBus(redisUrl: string): Promise<Bus> {
  if (!redisUrl) return new MemoryBus();
  const { default: Redis } = await import("ioredis");
  const pub = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    connectTimeout: 3000,
    retryStrategy: (times: number) => Math.min(times * 200, 2000),
  });
  // The subscriber waits for Redis for as long as it takes.
  const sub = pub.duplicate({ maxRetriesPerRequest: null });
  let lastLog = 0;
  for (const client of [pub, sub]) {
    client.on("error", (error: Error) => {
      if (Date.now() - lastLog < 30_000) return;
      lastLog = Date.now();
      console.warn(`[bus] Redis error (${error.message}); serving this instance's fans locally until it returns.`);
    });
  }
  const bus = new RedisBus(pub as unknown as RedisLike, sub as unknown as RedisLike);
  const subscribed = bus.start().then(
    () => {
      console.log("[bus] Redis pub/sub enabled");
    },
    () => undefined,
  );
  await Promise.race([subscribed, new Promise<void>((resolve) => setTimeout(resolve, 3000).unref())]);
  return bus;
}

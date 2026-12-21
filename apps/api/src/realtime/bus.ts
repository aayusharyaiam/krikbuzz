import { randomUUID } from "node:crypto";
import type { WsMessage } from "@krikbuzz/shared";

export type MessageHandler = (message: WsMessage) => void;

export interface Bus {
  readonly mode: "memory" | "redis";
  publish(matchId: string, message: WsMessage): void;
  subscribe(matchId: string, handler: MessageHandler): () => void;
  close(): Promise<void>;
}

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

interface RedisLike {
  publish(channel: string, message: string): Promise<number>;
  subscribe(channel: string): Promise<unknown>;
  unsubscribe(channel: string): Promise<unknown>;
  on(event: string, listener: (...args: string[]) => void): unknown;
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
  private readonly channels = new Set<string>();

  constructor(
    private readonly pub: RedisLike,
    private readonly sub: RedisLike,
  ) {
    this.sub.on("message", (channel: string, payload: string) => {
      const matchId = channel.startsWith("krikbuzz:match:") ? channel.slice("krikbuzz:match:".length) : null;
      if (!matchId) return;
      try {
        const envelope = JSON.parse(payload) as { origin?: string; message?: WsMessage };
        if (!envelope.message || envelope.origin === this.instanceId) return;
        this.dispatchLocal(matchId, envelope.message);
      } catch (error) {
        console.error("[bus] bad redis message", error);
      }
    });
  }

  private channel(matchId: string): string {
    return `krikbuzz:match:${matchId}`;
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
    void this.pub.publish(this.channel(matchId), envelope).catch((error: unknown) => {
      console.error("[bus] redis publish failed; served locally only", error);
    });
  }

  subscribe(matchId: string, handler: MessageHandler): () => void {
    let set = this.handlers.get(matchId);
    if (!set) {
      set = new Set();
      this.handlers.set(matchId, set);
    }
    set.add(handler);
    if (!this.channels.has(matchId)) {
      this.channels.add(matchId);
      void this.sub.subscribe(this.channel(matchId)).catch((error: unknown) => {
        console.error("[bus] redis subscribe failed", error);
      });
    }
    return () => {
      const current = this.handlers.get(matchId);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.handlers.delete(matchId);
        this.channels.delete(matchId);
        void this.sub.unsubscribe(this.channel(matchId)).catch(() => undefined);
      }
    };
  }

  async close(): Promise<void> {
    this.handlers.clear();
    this.channels.clear();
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

export async function createBus(redisUrl: string): Promise<Bus> {
  if (!redisUrl) return new MemoryBus();
  try {
    const { default: Redis } = await import("ioredis");
    const options = {
      lazyConnect: false,
      maxRetriesPerRequest: 2,
      connectTimeout: 1500,
      retryStrategy: (times: number) => Math.min(times * 200, 2000),
    };
    const pub = new Redis(redisUrl, options) as unknown as RedisLike;
    const sub = (pub as unknown as { duplicate(): RedisLike }).duplicate();
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("Redis connection timed out")), 2000).unref();
    });
    await Promise.race([
      Promise.all([
        (pub as unknown as { ping(): Promise<string> }).ping(),
        (sub as unknown as { ping(): Promise<string> }).ping(),
      ]),
      timeout,
    ]);
    console.log("[bus] Redis pub/sub enabled");
    return new RedisBus(pub, sub);
  } catch (error) {
    console.warn(
      `[bus] Redis unavailable (${(error as Error).message}); using in-process fan-out. ` +
        "Run one instance or fix REDIS_URL to scale out.",
    );
    return new MemoryBus();
  }
}

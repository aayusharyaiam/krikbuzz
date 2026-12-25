import type { WsMessage } from "@krikbuzz/shared";
import type { Bus } from "./bus.js";

/** What the hub needs from a socket wrapper. */
export interface ClientSink {
  /** `ballSeq` is set for ball messages so the sink can keep them in order. */
  send(data: string, ballSeq?: number): void;
  close(code: number, reason: string): void;
  /** Bytes waiting in the socket buffer. */
  bufferedAmount(): number;
  isOpen(): boolean;
}

/** Close a client that cannot keep up; it will reconnect with its last seq. */
export const SLOW_CLIENT_BUFFER_BYTES = 512 * 1024;

/**
 * Fan-out hub. One bus subscription per match; one JSON serialization per
 * message; a slow socket is disconnected rather than allowed to grow memory.
 */
export class Hub {
  private readonly clients = new Map<string, Set<ClientSink>>();
  private readonly unsubscribers = new Map<string, () => void>();

  constructor(private readonly bus: Bus) {}

  get mode(): "memory" | "redis" {
    return this.bus.mode;
  }

  publish(matchId: string, message: WsMessage): void {
    this.bus.publish(matchId, message);
  }

  add(matchId: string, client: ClientSink): void {
    let set = this.clients.get(matchId);
    if (!set) {
      set = new Set();
      this.clients.set(matchId, set);
      this.unsubscribers.set(
        matchId,
        this.bus.subscribe(matchId, (message) => this.fanOut(matchId, message)),
      );
    }
    set.add(client);
  }

  remove(matchId: string, client: ClientSink): void {
    const set = this.clients.get(matchId);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) {
      this.clients.delete(matchId);
      this.unsubscribers.get(matchId)?.();
      this.unsubscribers.delete(matchId);
    }
  }

  /** Whether anyone may be watching. Behind Redis, fans can be on another instance. */
  hasAudience(matchId: string): boolean {
    return this.bus.mode === "redis" || this.clientCount(matchId) > 0;
  }

  clientCount(matchId: string): number {
    return this.clients.get(matchId)?.size ?? 0;
  }

  /** Total connected sockets across matches (diagnostics). */
  totalClients(): number {
    let total = 0;
    for (const set of this.clients.values()) total += set.size;
    return total;
  }

  private fanOut(matchId: string, message: WsMessage): void {
    const set = this.clients.get(matchId);
    if (!set || set.size === 0) return;
    const data = JSON.stringify(message);
    const ballSeq = message.type === "ball" ? message.seq : undefined;
    for (const client of set) {
      try {
        if (!client.isOpen()) {
          set.delete(client);
          continue;
        }
        if (client.bufferedAmount() > SLOW_CLIENT_BUFFER_BYTES) {
          // A stalled fan must not hold a ball for everyone else or grow our heap.
          client.close(1013, "Client too slow; reconnect with since");
          set.delete(client);
          continue;
        }
        client.send(data, ballSeq);
      } catch {
        set.delete(client);
        try {
          client.close(1011, "Send failed");
        } catch {
          // ignore
        }
      }
    }
    if (set.size === 0) this.cleanupEmpty(matchId);
  }

  private cleanupEmpty(matchId: string): void {
    const set = this.clients.get(matchId);
    if (set && set.size === 0) {
      this.clients.delete(matchId);
      this.unsubscribers.get(matchId)?.();
      this.unsubscribers.delete(matchId);
    }
  }
}

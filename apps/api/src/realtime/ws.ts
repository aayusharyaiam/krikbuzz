import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type { Store } from "../db/store.js";
import type { ClientSink, Hub } from "./hub.js";

const BACKLOG_BATCH = 200;
const MAX_PENDING = 5000;
/** Kept well under the hub's slow-client limit so a long replay is not mistaken for one. */
const REPLAY_BUFFER_BYTES = 128 * 1024;

export interface WsQuery {
  matchId: string | null;
  since: number;
}

export function parseWsQuery(rawUrl: string | undefined): WsQuery {
  const url = new URL(rawUrl ?? "/ws", "http://localhost");
  if (url.pathname !== "/ws") return { matchId: null, since: 0 };
  const matchId = url.searchParams.get("matchId");
  const raw = url.searchParams.get("since") ?? url.searchParams.get("lastSeq");
  const parsed = raw !== null && raw !== "" && Number.isFinite(Number(raw)) ? Math.floor(Number(raw)) : 0;
  return { matchId, since: Math.max(0, parsed) };
}

/**
 * Socket wrapper that owns the ordering guarantee: every ball after the
 * client's seq, exactly once, in order.
 *
 * Hub messages are queued while missed balls are read from the database, then
 * flushed. Balls the replay already covered are dropped. If a live ball ever
 * skips ahead (a dropped Redis message, say) the client goes back to replaying
 * from the database, so a hole is repaired instead of delivered.
 */
class LiveClient implements ClientSink {
  private replaying = true;
  private pending: { data: string; ballSeq?: number }[] = [];
  private closed = false;

  constructor(
    private readonly ws: WebSocket,
    private readonly matchId: string,
    private readonly store: Store,
    private lastSeq: number,
  ) {
    ws.on("close", () => {
      this.closed = true;
      this.pending = [];
    });
  }

  isOpen(): boolean {
    return !this.closed && this.ws.readyState === WebSocket.OPEN;
  }

  bufferedAmount(): number {
    return this.ws.bufferedAmount;
  }

  /** Called by the hub for every live message. */
  send(data: string, ballSeq?: number): void {
    if (this.replaying) {
      if (this.pending.length >= MAX_PENDING) {
        this.close(1013, "Replay too slow; reconnect with since");
        return;
      }
      this.pending.push({ data, ballSeq });
      return;
    }
    if (ballSeq !== undefined) {
      if (ballSeq <= this.lastSeq) return;
      if (ballSeq > this.lastSeq + 1) {
        this.replaying = true;
        this.pending.push({ data, ballSeq });
        this.replay().catch((error) => {
          console.error("[ws] gap repair failed", error);
          this.close(1011, "Replay failed");
        });
        return;
      }
      this.lastSeq = ballSeq;
    }
    this.write(data);
  }

  /** Greet the client, then replay everything after its seq. */
  async start(): Promise<void> {
    const state = await this.store.getMatchState(this.matchId);
    if (!state) return;
    // A seq from the future means the client outlived a database reset. Start
    // it from here rather than withholding balls until the count catches up.
    this.lastSeq = Math.min(this.lastSeq, state.lastSeq);
    this.write(JSON.stringify({ type: "hello", matchId: this.matchId, seq: state.lastSeq, state }));
    await this.replay();
  }

  private async replay(): Promise<void> {
    for (;;) {
      const batch = await this.store.listBallsSince(this.matchId, this.lastSeq, BACKLOG_BATCH);
      if (!this.isOpen()) return;
      for (const ball of batch) {
        this.write(JSON.stringify({ type: "ball", ...ball }));
        this.lastSeq = ball.seq;
      }
      if (batch.length < BACKLOG_BATCH) break;
      await this.drained();
    }
    this.replaying = false;
    const queued = this.pending;
    this.pending = [];
    // send() may switch back to replaying; it then re-queues the remainder.
    for (const { data, ballSeq } of queued) this.send(data, ballSeq);
  }

  /** Let a long replay leave the socket buffer before queueing more of it. */
  private async drained(): Promise<void> {
    while (this.isOpen() && this.ws.bufferedAmount > REPLAY_BUFFER_BYTES) {
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
  }

  private write(data: string): void {
    if (this.isOpen()) this.ws.send(data);
  }

  close(code: number, reason: string): void {
    try {
      this.ws.close(code, reason);
    } catch {
      // ignore
    }
  }
}

export interface WsHandle {
  wss: WebSocketServer;
  close(): Promise<void>;
}

function rejectUpgrade(socket: Duplex, status: string): void {
  try {
    if (socket.writable) socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  } catch {
    // ignore
  }
  socket.destroy();
}

/**
 * Attach the `/ws?matchId=<id>&since=<seq>` endpoint to the HTTP server.
 *
 * Reconnect replay is race-free: the client is registered with the hub
 * *before* the backlog is read, so live balls arriving during the async
 * backlog send are queued and flushed after it, minus any the replay covered.
 */
export function attachWebSocket(server: HttpServer, store: Store, hub: Hub): WsHandle {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });

  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const query = parseWsQuery(request.url);
    if (!query.matchId) {
      rejectUpgrade(socket, "400 Bad Request");
      return;
    }
    const matchId = query.matchId;
    socket.on("error", () => {
      // A client that drops during the async lookup must not crash the server.
    });

    // The match lookup is async (Postgres); answer the upgrade afterwards.
    void (async () => {
      try {
        const match = await store.getMatch(matchId);
        if (socket.destroyed) return;
        if (!match) {
          rejectUpgrade(socket, "404 Not Found");
          return;
        }
        wss.handleUpgrade(request, socket, head, (ws) => {
          handleConnection(ws, matchId, query.since);
        });
      } catch (error) {
        console.error("[ws] upgrade failed", error);
        rejectUpgrade(socket, "500 Internal Server Error");
      }
    })();
  };

  const handleConnection = (ws: WebSocket, matchId: string, since: number): void => {
    const client = new LiveClient(ws, matchId, store, since);
    const isAlive = { value: true };
    ws.on("pong", () => {
      isAlive.value = true;
    });

    // Register before reading the backlog: nothing published from now on can
    // slip between the replay and the live stream.
    hub.add(matchId, client);

    ws.on("close", () => hub.remove(matchId, client));
    ws.on("error", () => {
      hub.remove(matchId, client);
      try {
        ws.terminate();
      } catch {
        // ignore
      }
    });

    client.start().catch((error) => {
      console.error("[ws] backlog replay failed", error);
      hub.remove(matchId, client);
      client.close(1011, "Replay failed");
    });

    // Heartbeat: drop half-open connections so they reconnect and catch up.
    const heartbeat = setInterval(() => {
      if (!isAlive.value) {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        return;
      }
      isAlive.value = false;
      try {
        ws.ping();
      } catch {
        // ignore
      }
    }, 30_000);
    heartbeat.unref?.();
    ws.on("close", () => clearInterval(heartbeat));
  };

  server.on("upgrade", onUpgrade);

  return {
    wss,
    close: async () => {
      server.off("upgrade", onUpgrade);
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // ignore
        }
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}

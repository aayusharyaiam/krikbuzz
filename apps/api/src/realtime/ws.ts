import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type { Store } from "../db/store.js";
import type { ClientSink, Hub } from "./hub.js";

const BACKLOG_BATCH = 100;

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
 * Socket wrapper that buffers hub messages while the reconnect backlog is
 * being flushed, so a client always receives missed balls (in order) and only
 * then live ones. Also used by the hub to detect slow consumers.
 */
class LiveClient implements ClientSink {
  private ready = false;
  private pending: string[] = [];
  private closed = false;

  constructor(private readonly ws: WebSocket) {
    ws.on("close", () => {
      this.closed = true;
    });
  }

  isOpen(): boolean {
    return !this.closed && this.ws.readyState === WebSocket.OPEN;
  }

  bufferedAmount(): number {
    return this.ws.bufferedAmount;
  }

  /** Called by the hub. Queues while the backlog is still being sent. */
  send(data: string): void {
    if (!this.ready) {
      // Bound the buffer; the hub closes clients that are already slow.
      if (this.pending.length < 10_000) this.pending.push(data);
      return;
    }
    if (this.isOpen()) this.ws.send(data);
  }

  /** Send directly, bypassing the pending queue (backlog + hello only). */
  sendDirect(data: string): void {
    if (this.isOpen()) this.ws.send(data);
  }

  /** Flush live messages queued during the backlog. */
  markReady(): void {
    if (this.ready || !this.isOpen()) return;
    this.ready = true;
    const queued = this.pending;
    this.pending = [];
    for (const data of queued) {
      if (!this.isOpen()) break;
      this.ws.send(data);
    }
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
 * backlog send are queued and flushed after it. Sequence numbers let the
 * client drop anything it already has.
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
    const client = new LiveClient(ws);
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

    void (async () => {
      const [state, latestSeq] = await Promise.all([
        store.getMatchState(matchId),
        store.maxSeq(matchId),
      ]);
      if (!client.isOpen()) return;
      client.sendDirect(JSON.stringify({ type: "hello", matchId, seq: latestSeq, state }));

      // Snapshot the backlog. Live balls published while we yield between
      // batches are captured by hub -> client.pending.
      const backlog = await store.listBallsSince(matchId, since);
      for (let index = 0; index < backlog.length; index += BACKLOG_BATCH) {
        if (!client.isOpen()) return;
        const batch = backlog.slice(index, index + BACKLOG_BATCH);
        for (const ball of batch) {
          client.sendDirect(JSON.stringify({ type: "ball", ...ball }));
        }
        if (index + BACKLOG_BATCH < backlog.length) {
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      }

      if (!client.isOpen()) return;
      client.markReady();
    })().catch((error) => {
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

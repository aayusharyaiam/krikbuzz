import type { CommentarySource, WsMessage } from "@krikbuzz/shared";

export type ConnectionStatus = "connecting" | "live" | "reconnecting" | "offline" | "closed";

/** Minimal browser WebSocket surface, so tests can supply a fake socket. */
export interface SocketLike {
  readyState: number;
  onopen: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface MatchSocketOptions {
  /** ws:// or wss:// base, e.g. `ws://localhost:4000/ws` */
  url: string;
  matchId: string;
  /** Seq the client already has; the server replays every ball after it. */
  since: number;
  onMessage: (message: WsMessage) => void;
  onStatus?: (status: ConnectionStatus) => void;
  /** Optional: called whenever a reconnect succeeded (not the first connect). */
  onReconnect?: () => void;
  createSocket?: (url: string) => SocketLike;
  baseDelayMs?: number;
  maxDelayMs?: number;
  random?: () => number;
}

const OPEN = 1;

export function buildSocketUrl(base: string, matchId: string, since: number): string {
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}matchId=${encodeURIComponent(matchId)}&since=${Math.max(0, Math.floor(since))}`;
}

export function defaultSocketUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}

/**
 * Resilient match socket.
 *
 * - Remembers the highest contiguous ball seq and reconnects with
 *   `since=<lastSeq>`, so missed balls are replayed in order before live ones.
 * - Drops duplicate/stale balls (`seq <= lastSeq`).
 * - If a gap is ever seen (`seq > lastSeq + 1`), reconnects immediately so the
 *   server can replay the missing range instead of showing a hole in the feed.
 * - Reconnects with exponential backoff + jitter, and immediately when the
 *   browser comes back online.
 */
export class MatchSocket {
  private socket: SocketLike | null = null;
  private stopped = true;
  private attempts = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private hasConnectedOnce = false;
  private lastSeq: number;
  private status: ConnectionStatus = "closed";
  private readonly url: string;
  private readonly matchId: string;
  private readonly onMessage: (message: WsMessage) => void;
  private readonly onStatus: ((status: ConnectionStatus) => void) | undefined;
  private readonly onReconnect: (() => void) | undefined;
  private readonly createSocket: (url: string) => SocketLike;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly random: () => number;
  private readonly handleOnline = () => {
    if (this.stopped) return;
    if (this.status !== "live") this.reconnectNow();
  };
  private readonly handleOffline = () => {
    if (this.stopped) return;
    this.setStatus("offline");
    this.socket?.close();
  };

  constructor(options: MatchSocketOptions) {
    this.url = options.url;
    this.matchId = options.matchId;
    this.lastSeq = Math.max(0, Math.floor(options.since));
    this.onMessage = options.onMessage;
    this.onStatus = options.onStatus;
    this.onReconnect = options.onReconnect;
    this.createSocket =
      options.createSocket ?? ((url) => new WebSocket(url) as unknown as SocketLike);
    this.baseDelayMs = options.baseDelayMs ?? 500;
    this.maxDelayMs = options.maxDelayMs ?? 8000;
    this.random = options.random ?? Math.random;
  }

  get currentSeq(): number {
    return this.lastSeq;
  }

  get currentStatus(): ConnectionStatus {
    return this.status;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.handleOnline);
      window.addEventListener("offline", this.handleOffline);
    }
    this.open();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.handleOnline);
      window.removeEventListener("offline", this.handleOffline);
    }
    this.setStatus("closed");
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  reconnectNow(): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    this.attempts = 0;
    this.open();
  }

  private setStatus(status: ConnectionStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.onStatus?.(status);
  }

  private open(): void {
    if (this.stopped) return;
    const url = buildSocketUrl(this.url, this.matchId, this.lastSeq);
    let socket: SocketLike;
    try {
      socket = this.createSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    let firstBall = false;
    this.setStatus(this.hasConnectedOnce ? "reconnecting" : "connecting");

    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.attempts = 0;
      this.setStatus("live");
      if (this.hasConnectedOnce) this.onReconnect?.();
      this.hasConnectedOnce = true;
    };

    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      let message: WsMessage;
      try {
        message = JSON.parse(String(event.data)) as WsMessage;
      } catch {
        return;
      }
      if (!message || typeof message !== "object" || typeof message.type !== "string") return;

      // The server is behind us: its database was reset. Follow it from here.
      if (message.type === "hello") {
        if (message.seq < this.lastSeq) this.lastSeq = message.seq;
        firstBall = true;
      }

      if (message.type === "ball") {
        // Duplicate or stale (e.g. replay overlapping a live ball): ignore.
        if (message.seq <= this.lastSeq) return;
        // Hole in the sequence: ask the server to replay from our last seq. A
        // hole right after connecting is different. The server just replayed
        // all it has, so older balls are gone and asking again cannot help.
        const oldestKept = firstBall;
        firstBall = false;
        if (!oldestKept && this.lastSeq > 0 && message.seq > this.lastSeq + 1) {
          this.reconnectNow();
          return;
        }
        this.lastSeq = message.seq;
      }
      // `hello` carries the latest server seq, but the backlog follows it, so
      // we must not advance lastSeq from hello or the replay would be skipped.
      this.onMessage(message);
    };

    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      // `close` always follows `error` in browsers; nothing else to do.
    };
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    this.attempts += 1;
    const exp = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** Math.min(this.attempts - 1, 10));
    const jitter = exp * 0.2 * this.random();
    const delay = Math.round(exp * 0.8 + jitter);
    this.setStatus(typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "reconnecting");
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.open();
    }, delay);
  }
}

/* ── pure feed helpers (unit-tested) ───────────────────────────────────── */

/** Insert a ball into a seq-ordered feed, dropping duplicates, keeping newest `max`. */
export function upsertBall(feed: readonly import("@krikbuzz/shared").Ball[], ball: import("@krikbuzz/shared").Ball, max = 80) {
  const next = feed.some((item) => item.seq === ball.seq)
    ? feed.map((item) => (item.seq === ball.seq ? { ...item, ...ball } : item))
    : [...feed, ball];
  next.sort((a, b) => a.seq - b.seq);
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Apply the final commentary text to the matching ball (or ignore if not loaded). */
export function applyCommentary<T extends { seq: number; commentary: string | null; commentarySource?: CommentarySource | null }>(
  feed: readonly T[],
  seq: number,
  text: string,
  source: CommentarySource = "template",
): T[] {
  let changed = false;
  const next = feed.map((item) => {
    if (item.seq !== seq) return item;
    changed = true;
    return { ...item, commentary: text, commentarySource: source };
  });
  return changed ? next : (feed as T[]);
}

/** Append a chat message once, keeping the newest `max`. */
export function appendChat<T extends { id: string }>(list: readonly T[], message: T, max = 100): T[] {
  if (list.some((item) => item.id === message.id)) return list as T[];
  const next = [...list, message];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Merge replayed backlog into a snapshot without duplicates, ordered by seq. */
export function mergeBalls(
  existing: readonly import("@krikbuzz/shared").Ball[],
  incoming: readonly import("@krikbuzz/shared").Ball[],
  max = 80,
) {
  const bySeq = new Map<number, import("@krikbuzz/shared").Ball>();
  for (const ball of existing) bySeq.set(ball.seq, ball);
  for (const ball of incoming) {
    const current = bySeq.get(ball.seq);
    // Prefer whichever copy already has commentary text.
    bySeq.set(ball.seq, current?.commentary && !ball.commentary ? current : ball);
  }
  const merged = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  return merged.length > max ? merged.slice(merged.length - max) : merged;
}

export function isSocketOpen(socket: SocketLike | null): boolean {
  return socket !== null && socket.readyState === OPEN;
}

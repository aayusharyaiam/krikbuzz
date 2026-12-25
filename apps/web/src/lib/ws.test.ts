import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ball, WsMessage } from "@krikbuzz/shared";
import {
  MatchSocket,
  appendChat,
  applyCommentary,
  buildSocketUrl,
  mergeBalls,
  upsertBall,
  type SocketLike,
} from "./ws";

class FakeSocket implements SocketLike {
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  sent: string[] = [];
  closed = false;

  constructor(readonly url: string) {}

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.closed = true;
    this.readyState = 3;
  }

  open() {
    this.readyState = 1;
    this.onopen?.({});
  }

  deliver(message: unknown) {
    this.onmessage?.({ data: typeof message === "string" ? message : JSON.stringify(message) });
  }

  drop() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

function ball(seq: number, overrides: Partial<Ball> = {}): Ball {
  return {
    matchId: "demo",
    seq,
    cycle: 1,
    innings: 1,
    over: Math.floor((seq - 1) / 6) + 1,
    ballInOver: ((seq - 1) % 6) + 1,
    legal: true,
    batter: "V Kohli",
    bowler: "P Cummins",
    runs: 1,
    extras: 0,
    extraType: null,
    totalRuns: 1,
    wicket: false,
    wicketType: null,
    dismissed: null,
    score: { runs: seq, wickets: 0, overs: "0.1", legalBalls: seq, runRate: 6 },
    commentary: null,
    commentarySource: null,
    createdAt: "2026-12-21T00:00:00.000Z",
    ...overrides,
  };
}

describe("socket URL helpers", () => {
  it("encodes match id and clamps since", () => {
    expect(buildSocketUrl("ws://localhost:4000/ws", "demo", 12)).toBe(
      "ws://localhost:4000/ws?matchId=demo&since=12",
    );
    expect(buildSocketUrl("wss://x.test/ws?token=a", "a b", -4)).toBe(
      "wss://x.test/ws?token=a&matchId=a%20b&since=0",
    );
    expect(buildSocketUrl("ws://x/ws", "demo", 3.9)).toBe("ws://x/ws?matchId=demo&since=3");
  });
});

describe("feed helpers", () => {
  it("upserts balls ordered by seq, replacing duplicates and capping the window", () => {
    const feed = [ball(2), ball(1), ball(3)];
    expect(upsertBall(feed, ball(2, { commentary: "updated" })).map((b) => b.seq)).toEqual([1, 2, 3]);
    expect(upsertBall(feed, ball(2, { commentary: "updated" }))[1]?.commentary).toBe("updated");
    expect(upsertBall([ball(1), ball(2), ball(3)], ball(4), 3).map((b) => b.seq)).toEqual([2, 3, 4]);
  });

  it("applies commentary only to the matching ball", () => {
    const feed = [ball(1), ball(2, { commentary: null })];
    const next = applyCommentary(feed, 2, "What a shot!");
    expect(next[1]?.commentary).toBe("What a shot!");
    expect(next[0]).toBe(feed[0]);
    expect(applyCommentary(feed, 99, "nope")).toBe(feed);
  });

  it("appends chat once and caps the list", () => {
    const a = { id: "a" };
    const b = { id: "b" };
    const c = { id: "c" };
    const list = [a, b];
    expect(appendChat(list, b)).toBe(list);
    expect(appendChat(list, c, 2)).toEqual([b, c]);
  });

  it("merges replayed balls without dropping existing commentary", () => {
    const existing = [ball(1, { commentary: "kept" }), ball(3)];
    const incoming = [ball(2), ball(3, { commentary: "new" })];
    const merged = mergeBalls(existing, incoming);
    expect(merged.map((b) => b.seq)).toEqual([1, 2, 3]);
    expect(merged[0]?.commentary).toBe("kept");
    expect(merged[2]?.commentary).toBe("new");
    // An incoming copy without commentary must not wipe existing text.
    expect(mergeBalls(existing, [ball(1, { commentary: null })])[0]?.commentary).toBe("kept");
  });
});

describe("MatchSocket", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
    vi.stubGlobal("navigator", { onLine: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function harness(since: number) {
    const sockets: FakeSocket[] = [];
    const messages: WsMessage[] = [];
    const statuses: string[] = [];
    const onReconnect = vi.fn();
    const client = new MatchSocket({
      url: "ws://localhost:4000/ws",
      matchId: "demo",
      since,
      onMessage: (message) => messages.push(message),
      onStatus: (status) => statuses.push(status),
      onReconnect,
      createSocket: (url) => {
        const socket = new FakeSocket(url);
        sockets.push(socket);
        return socket;
      },
      baseDelayMs: 1000,
      maxDelayMs: 8000,
      random: () => 0,
    });
    return { client, sockets, messages, statuses, onReconnect };
  }

  it("connects with since and forwards sequential balls", () => {
    const { client, sockets, messages, statuses } = harness(5);
    client.start();
    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.url).toBe("ws://localhost:4000/ws?matchId=demo&since=5");
    expect(statuses).toEqual(["connecting"]);

    sockets[0]!.open();
    expect(statuses).toEqual(["connecting", "live"]);

    sockets[0]!.deliver({ type: "hello", matchId: "demo", seq: 8, state: {} });
    sockets[0]!.deliver({ type: "ball", ...ball(6) });
    sockets[0]!.deliver({ type: "ball", ...ball(7) });

    expect(client.currentSeq).toBe(7);
    expect(messages.map((m) => m.type)).toEqual(["hello", "ball", "ball"]);
    // hello must not move the replay cursor: replay follows hello.
    expect(sockets[0]?.url).toContain("since=5");
  });

  it("drops stale and duplicate balls and ignores malformed frames", () => {
    const { client, sockets, messages } = harness(5);
    client.start();
    sockets[0]!.open();
    sockets[0]!.deliver({ type: "ball", ...ball(6) });
    sockets[0]!.deliver({ type: "ball", ...ball(6) });
    sockets[0]!.deliver({ type: "ball", ...ball(4) });
    sockets[0]!.deliver("not json");
    sockets[0]!.deliver({ nope: true });
    expect(messages).toHaveLength(1);
    expect(client.currentSeq).toBe(6);
  });

  it("reconnects with since=<lastSeq> and replays in order before live", () => {
    const { client, sockets, messages, onReconnect } = harness(5);
    client.start();
    sockets[0]!.open();
    sockets[0]!.deliver({ type: "ball", ...ball(6) });
    sockets[0]!.drop();
    expect(client.currentStatus).toBe("reconnecting");

    // Exponential backoff with jitter=0 → 0.8 * 1000 = 800ms.
    vi.advanceTimersByTime(799);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    expect(sockets[1]?.url).toBe("ws://localhost:4000/ws?matchId=demo&since=6");
    expect(onReconnect).not.toHaveBeenCalled();

    sockets[1]!.open();
    expect(client.currentStatus).toBe("live");
    expect(onReconnect).toHaveBeenCalledTimes(1);

    // Backlog 7, 8 and live 9 arrive in order after hello.
    sockets[1]!.deliver({ type: "hello", matchId: "demo", seq: 9, state: {} });
    sockets[1]!.deliver({ type: "ball", ...ball(7) });
    sockets[1]!.deliver({ type: "ball", ...ball(8) });
    sockets[1]!.deliver({ type: "ball", ...ball(9) });
    expect(messages.filter((m) => m.type === "ball").map((m) => (m as Ball).seq)).toEqual([6, 7, 8, 9]);
    expect(client.currentSeq).toBe(9);
  });

  it("accepts the oldest ball the server still has after a very long absence", () => {
    const { client, sockets, messages } = harness(50);
    client.start();
    sockets[0]!.open();
    sockets[0]!.deliver({ type: "hello", matchId: "demo", seq: 2000, state: {} });
    sockets[0]!.deliver({ type: "ball", ...ball(1996) });
    sockets[0]!.deliver({ type: "ball", ...ball(1997) });
    expect(sockets).toHaveLength(1);
    expect(messages.filter((message) => message.type === "ball")).toHaveLength(2);
    // A later hole is still repaired.
    sockets[0]!.deliver({ type: "ball", ...ball(1999) });
    expect(sockets).toHaveLength(2);
    expect(sockets[1]!.url).toContain("since=1997");
  });

  it("reconnects immediately when it detects a sequence gap", () => {
    const onMessage = vi.fn();
    const sockets: FakeSocket[] = [];
    const client = new MatchSocket({
      url: "ws://ws.test/ws",
      matchId: "demo",
      since: 10,
      onMessage,
      createSocket: (url) => {
        const socket = new FakeSocket(url);
        sockets.push(socket);
        return socket;
      },
    });
    client.start();
    sockets[0]!.open();
    sockets[0]!.deliver({ type: "ball", ...ball(13) });

    expect(onMessage).not.toHaveBeenCalled();
    expect(sockets[0]?.closed).toBe(true);
    expect(sockets).toHaveLength(2);
    expect(sockets[1]?.url).toBe("ws://ws.test/ws?matchId=demo&since=10");
    expect(client.currentSeq).toBe(10);
  });

  it("backs off exponentially and caps at maxDelayMs", () => {
    const sockets: FakeSocket[] = [];
    const client = new MatchSocket({
      url: "ws://ws.test/ws",
      matchId: "demo",
      since: 0,
      onMessage: vi.fn(),
      createSocket: (url) => {
        const socket = new FakeSocket(url);
        sockets.push(socket);
        return socket;
      },
      baseDelayMs: 1000,
      maxDelayMs: 8000,
      random: () => 0,
    });
    client.start();
    // Attempt 1 fails before opening.
    sockets[0]!.drop();
    vi.advanceTimersByTime(799);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    // Attempt 2 fails: delay is 1600ms.
    sockets[1]!.drop();
    vi.advanceTimersByTime(1599);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);
    // Keep failing until capped at 8s.
    sockets[2]!.drop(); // 3200
    vi.advanceTimersByTime(3200);
    expect(sockets).toHaveLength(4);
    sockets[3]!.drop(); // 6400
    vi.advanceTimersByTime(6400);
    expect(sockets).toHaveLength(5);
    sockets[4]!.drop(); // exp capped at 8000 → with jitter=0 the delay is 6400ms
    vi.advanceTimersByTime(6399);
    expect(sockets).toHaveLength(5);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(6);
    sockets[5]!.drop(); // still capped
    vi.advanceTimersByTime(6400);
    expect(sockets).toHaveLength(7);
  });

  it("stops cleanly and does not reconnect afterwards", () => {
    const { client, sockets } = harness(3);
    client.start();
    sockets[0]!.open();
    client.stop();
    expect(sockets[0]?.closed).toBe(true);
    expect(client.currentStatus).toBe("closed");
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
  });
});

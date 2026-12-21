import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { BuiltApp } from "../src/app.js";
import { get, loginAdmin, makeApp, post, signup, waitFor } from "./helpers.js";

interface TestClient {
  ws: WebSocket;
  messages: Array<Record<string, unknown>>;
  receivedAt: number[];
}

function ballSeqs(client: TestClient): number[] {
  return client.messages
    .filter((message) => message.type === "ball")
    .map((message) => message.seq as number);
}

function connect(port: number, matchId: string, since: number): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${matchId}&since=${since}`);
    const client: TestClient = { ws, messages: [], receivedAt: [] };
    ws.on("message", (data) => {
      const parsed = JSON.parse(data.toString()) as Record<string, unknown>;
      client.messages.push(parsed);
      if (parsed.type === "ball") client.receivedAt.push(Date.now());
    });
    ws.once("open", () => resolve(client));
    ws.once("error", reject);
  });
}

async function closeClients(clients: TestClient[]): Promise<void> {
  await Promise.all(
    clients.map(
      (client) =>
        new Promise<void>((resolve) => {
          if (client.ws.readyState === WebSocket.CLOSED) return resolve();
          client.ws.once("close", () => resolve());
          client.ws.close();
        }),
    ),
  );
}

describe("realtime WebSocket hub", () => {
  let built: BuiltApp;
  let adminToken: string;
  let port: number;
  const sockets: TestClient[] = [];

  beforeAll(async () => {
    built = await makeApp();
    adminToken = await loginAdmin(built.app);
    await built.app.listen({ port: 0, host: "127.0.0.1" });
    const address = built.app.server.address();
    if (!address || typeof address === "string") throw new Error("No address");
    port = address.port;
  });

  afterAll(async () => {
    await closeClients(sockets);
    await built.close();
  });

  async function connectTracked(since: number): Promise<TestClient> {
    const client = await connect(port, "demo", since);
    sockets.push(client);
    await waitFor(() => client.messages.find((message) => message.type === "hello"), 5000, "hello");
    return client;
  }

  async function latestSeq(): Promise<number> {
    const response = await get(built.app, "/api/matches/demo/balls?since=0");
    const balls = response.json().balls as { seq: number }[];
    return balls.length === 0 ? 0 : balls[balls.length - 1]!.seq;
  }

  it("streams every ball as { type: 'ball', seq } with increasing seq", async () => {
    const start = await latestSeq();
    const client = await connectTracked(start);

    const simulated = await post(built.app, "/api/matches/demo/simulate", { count: 3 }, adminToken);
    expect(simulated.statusCode).toBe(200);
    const expected = simulated.json().balls.map((ball: { seq: number }) => ball.seq);

    await waitFor(() => ballSeqs(client).length >= 3, 3000, "3 live balls");
    const received = ballSeqs(client).slice(0, 3);
    expect(received).toEqual(expected);
    for (const seq of received) expect(Number.isInteger(seq)).toBe(true);

    const first = client.messages.find((message) => message.type === "ball")!;
    expect(first).toMatchObject({
      type: "ball",
      matchId: "demo",
      seq: expected[0],
      score: { runs: expect.any(Number), overs: expect.any(String) },
    });
  });

  it("replays missed balls in order before live ones after reconnect", async () => {
    const before = await latestSeq();
    await post(built.app, "/api/matches/demo/simulate", { count: 3 }, adminToken);
    const missed = [before + 1, before + 2, before + 3];

    // First connection catches up from `before`, then disconnects.
    const first = await connectTracked(before);
    await waitFor(() => ballSeqs(first).length >= 3, 3000, "initial catch-up");
    expect(ballSeqs(first).slice(0, 3)).toEqual(missed);
    await closeClients([first]);

    // Two more balls happen while the fan is offline.
    await post(built.app, "/api/matches/demo/simulate", { count: 2 }, adminToken);

    // Reconnect with the last seq it processed; a live ball arrives immediately.
    const reconnected = await connectTracked(missed[2]!);
    await post(built.app, "/api/matches/demo/simulate", { count: 1 }, adminToken);
    await waitFor(() => ballSeqs(reconnected).length >= 3, 3000, "replay + live");

    const seqs = ballSeqs(reconnected);
    expect(seqs.slice(0, 3)).toEqual([before + 4, before + 5, before + 6]);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);

    // Every replayed ball arrives before the first live one.
    const ballMessages = reconnected.messages.filter((message) => message.type === "ball");
    expect(ballMessages.map((message) => message.seq).slice(0, 3)).toEqual([
      before + 4,
      before + 5,
      before + 6,
    ]);
  });

  it("delivers a full replay from since=0 in sequence order", async () => {
    const latest = await latestSeq();
    const client = await connectTracked(0);
    await waitFor(() => ballSeqs(client).length >= latest, 4000, "full replay");
    const seqs = ballSeqs(client);
    expect(seqs.slice(0, latest)).toEqual(Array.from({ length: latest }, (_, index) => index + 1));
  });

  it("fans out each ball to 50 connected clients in under one second", async () => {
    const start = await latestSeq();
    const clients = await Promise.all(
      Array.from({ length: 50 }, () => connect(port, "demo", start)),
    );
    sockets.push(...clients);
    await waitFor(
      () => clients.every((client) => client.messages.some((message) => message.type === "hello")),
      8000,
      "50 hellos",
    );

    const target = start + 1;
    const sentAt = Date.now();
    const simulated = await post(built.app, "/api/matches/demo/simulate", { count: 1 }, adminToken);
    expect(simulated.statusCode).toBe(200);
    expect(simulated.json().balls[0].seq).toBe(target);

    await waitFor(
      () => clients.every((client) => ballSeqs(client).includes(target)),
      5000,
      "ball to all 50 clients",
    );
    const elapsed = Math.max(...clients.map((client) => client.receivedAt[0] ?? Infinity)) - sentAt;

    for (const client of clients) {
      const seqs = ballSeqs(client);
      expect(seqs.filter((seq) => seq === target)).toHaveLength(1);
    }
    expect(elapsed).toBeLessThan(1000);
    expect(built.ctx.hub.clientCount("demo")).toBeGreaterThanOrEqual(50);
  });

  it("broadcasts fan chat messages to connected clients", async () => {
    const fan = await signup(built.app, "Chatter", "chatter-ws@test.local");
    const client = await connectTracked(await latestSeq());
    const response = await post(
      built.app,
      "/api/matches/demo/chat",
      { text: "What a start to the chase!" },
      fan.token,
    );
    expect(response.statusCode).toBe(201);
    const chat = await waitFor(
      () => client.messages.find((message) => message.type === "chat"),
      3000,
      "chat broadcast",
    );
    expect(chat).toMatchObject({
      type: "chat",
      matchId: "demo",
      message: { text: "What a start to the chase!", name: "Chatter", userId: fan.user.id },
    });
  });

  it("rejects upgrades for unknown matches", async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=missing&since=0`);
      ws.once("unexpected-response", (_request, response) => {
        resolve(response.statusCode ?? 0);
        ws.terminate();
      });
      ws.once("open", () => reject(new Error("should not connect")));
      ws.once("error", () => undefined);
    });
    expect(status).toBe(404);
  });
});

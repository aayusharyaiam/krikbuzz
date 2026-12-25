import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { BuiltApp } from "../src/app.js";
import { openDatabase } from "../src/db/database.js";
import { loginAdmin, makeApp, post, signup, waitFor } from "./helpers.js";

const redisUrl = process.env.REDIS_TEST_URL ?? "";

/** Two API instances over one database and a real Redis. CI provides one; locally set REDIS_TEST_URL. */
describe.skipIf(!redisUrl)("G1: two instances behind Redis", () => {
  let a: BuiltApp;
  let b: BuiltApp;
  let ws: WebSocket;
  const seqs: number[] = [];
  const chats: string[] = [];

  beforeAll(async () => {
    const database = await openDatabase({ dataDir: ":memory:" });
    a = await makeApp({ database, redisUrl });
    b = await makeApp({ database, redisUrl });
    await b.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (b.app.server.address() as { port: number }).port;
    ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    let greeted = false;
    ws.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === "hello") greeted = true;
      if (message.type === "ball") seqs.push(message.seq);
      if (message.type === "chat") chats.push(message.message.text);
    });
    await waitFor(() => greeted, 5000, "hello");
  });
  afterAll(async () => {
    ws?.terminate();
    await a?.close();
    await b?.close();
  });

  it("delivers balls and chat from instance A to a fan on instance B, in order and once", async () => {
    const admin = await loginAdmin(a.app);
    await post(a.app, "/api/matches/demo/simulate", { count: 10 }, admin);
    await waitFor(() => seqs.length >= 10, 3000, "balls via Redis");
    expect(seqs).toEqual(Array.from({ length: 10 }, (_, index) => index + 1));
    const fan = await signup(a.app);
    await post(a.app, "/api/matches/demo/chat", { text: "Hello from A" }, fan.token);
    await waitFor(() => chats.includes("Hello from A"), 3000, "chat via Redis");
  });

  it("repairs a hole from the database when Redis loses a ball", async () => {
    const before = seqs.at(-1)!;
    const lost = await a.ctx.simulator.step(1).then((result) => result.balls[0]!.seq);
    await waitFor(() => seqs.at(-1) === lost, 3000, "baseline ball");
    // Commit without announcing: exactly what a dropped publish looks like.
    await a.ctx.engine.commitDelivery("demo", {
      batter: "Virat Kohli", bowler: "Mitchell Starc", runsOffBat: 1, extraType: null, wicket: false,
    });
    await a.ctx.simulator.step(1);
    await waitFor(() => seqs.at(-1) === before + 3, 3000, "repaired hole");
    expect(seqs).toEqual(Array.from({ length: before + 3 }, (_, index) => index + 1));
  });

  it("shares one chat allowance across instances", async () => {
    const fan = await signup(a.app, "Roamer", `${randomUUID()}@test.local`);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const target = i % 2 === 0 ? a : b;
      statuses.push((await post(target.app, "/api/matches/demo/chat", { text: `msg ${i}` }, fan.token)).statusCode);
    }
    expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
  });

  it("lets only one instance bowl, and hands over when it stops", async () => {
    const start = await a.ctx.store.maxSeq("demo");
    a.ctx.simulator.start();
    b.ctx.simulator.start();
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const bowled = (await a.ctx.store.maxSeq("demo")) - start;
    expect(bowled).toBeGreaterThanOrEqual(2);
    expect(bowled).toBeLessThanOrEqual(3); // two instances bowling would make 5 or 6
    await a.ctx.simulator.stop();
    const handover = await a.ctx.store.maxSeq("demo");
    await waitFor(async () => (await a.ctx.store.maxSeq("demo")) > handover, 3000, "ball from the other instance");
  });
});

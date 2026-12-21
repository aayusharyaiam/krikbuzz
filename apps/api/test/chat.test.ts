import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BuiltApp } from "../src/app.js";
import { get, makeApp, post, signup } from "./helpers.js";

describe("fan chat: rate limit and moderation", () => {
  let built: BuiltApp;

  beforeAll(async () => {
    built = await makeApp();
  });

  afterAll(async () => {
    await built.close();
  });

  it("requires auth, validates text, stores and returns messages", async () => {
    const anon = await post(built.app, "/api/matches/demo/chat", { text: "hello" });
    expect(anon.statusCode).toBe(401);

    const fan = await signup(built.app, "Meera", "meera@test.local");
    const empty = await post(built.app, "/api/matches/demo/chat", { text: "   " }, fan.token);
    expect(empty.statusCode).toBe(400);

    const ok = await post(
      built.app,
      "/api/matches/demo/chat",
      { text: "  What an over!  " },
      fan.token,
    );
    expect(ok.statusCode).toBe(201);
    expect(ok.json().message).toMatchObject({
      matchId: "demo",
      userId: fan.user.id,
      name: "Meera",
      text: "What an over!",
    });
    expect(ok.headers["x-ratelimit-remaining"]).toBe("4");

    const history = await get(built.app, "/api/matches/demo/chat");
    expect(history.statusCode).toBe(200);
    expect(history.json().messages.at(-1)).toMatchObject({ text: "What an over!", name: "Meera" });
  });

  it("allows 5 messages per 10 seconds and rejects the 6th with 429", async () => {
    const fan = await signup(built.app, "Ravi", "ravi@test.local");
    for (let i = 1; i <= 5; i += 1) {
      const response = await post(built.app, "/api/matches/demo/chat", { text: `Message ${i}` }, fan.token);
      expect(response.statusCode).toBe(201);
    }
    const limited = await post(built.app, "/api/matches/demo/chat", { text: "Message 6" }, fan.token);
    expect(limited.statusCode).toBe(429);
    expect(limited.json().code).toBe("rate_limited");
    expect(Number(limited.headers["retry-after"])).toBeGreaterThanOrEqual(1);

    // The limit is per fan: another fan is unaffected.
    const other = await signup(built.app, "Sana", "sana@test.local");
    const otherPost = await post(built.app, "/api/matches/demo/chat", { text: "Hello all" }, other.token);
    expect(otherPost.statusCode).toBe(201);
  });

  it("blocks abuse with HTTP 422 and never stores or broadcasts it", async () => {
    const fan = await signup(built.app, "Modtest", "modtest@test.local");
    const before = (await get(built.app, "/api/matches/demo/chat?limit=200")).json().messages.length;

    const abuse = await post(built.app, "/api/matches/demo/chat", { text: "You are an idiot" }, fan.token);
    expect(abuse.statusCode).toBe(422);
    expect(abuse.json().code).toBe("moderation_blocked");

    const leet = await post(built.app, "/api/matches/demo/chat", { text: "sh1t take" }, fan.token);
    expect(leet.statusCode).toBe(422);

    const threat = await post(built.app, "/api/matches/demo/chat", { text: "I will kill you" }, fan.token);
    expect(threat.statusCode).toBe(422);

    const after = (await get(built.app, "/api/matches/demo/chat?limit=200")).json().messages.length;
    expect(after).toBe(before);
  });

  it("accepts messages up to 280 characters and rejects longer ones", async () => {
    const fan = await signup(built.app, "Longtext", "longtext@test.local");
    const tooLong = await post(built.app, "/api/matches/demo/chat", { text: "a".repeat(281) }, fan.token);
    expect(tooLong.statusCode).toBe(400);
    const max = await post(built.app, "/api/matches/demo/chat", { text: "a".repeat(280) }, fan.token);
    expect(max.statusCode).toBe(201);
  });
});

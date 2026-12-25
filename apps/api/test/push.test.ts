import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BuiltApp } from "../src/app.js";
import { isPushEndpoint } from "../src/push/push.js";
import { get, makeApp, post, waitFor } from "./helpers.js";

const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) };

describe("wicket push notifications", () => {
  let built: BuiltApp;
  const sent: { endpoint: string; payload: Record<string, string> }[] = [];

  beforeAll(async () => {
    built = await makeApp({
      pushSender: async (subscription, payload) => {
        if (subscription.endpoint.endsWith("/gone")) throw Object.assign(new Error("gone"), { statusCode: 410 });
        sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
      },
    });
  });
  afterAll(() => built.close());

  const deliver = (wicket: boolean) =>
    built.ctx.engine.applyDelivery("demo", {
      batter: "Virat Kohli",
      bowler: "Mitchell Starc",
      runsOffBat: 0,
      extraType: null,
      wicket,
      wicketType: "bowled",
    });

  it("only accepts real push services, so it cannot be aimed at private hosts", async () => {
    expect(isPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    for (const endpoint of [
      "http://fcm.googleapis.com/x",
      "https://169.254.169.254/latest",
      "https://localhost/x",
      "https://fcm.googleapis.com.evil.test/x",
      "https://evil.test/?push.apple.com",
    ]) {
      expect(isPushEndpoint(endpoint), endpoint).toBe(false);
      expect((await post(built.app, "/api/matches/demo/push/subscribe", { endpoint, keys })).statusCode).toBe(400);
    }
  });

  it("pushes wickets only, drops dead subscriptions and honours unsubscribe", async () => {
    expect((await get(built.app, "/api/push/key")).json().publicKey).toMatch(/^[\w-]{80,}$/);
    const live = "https://fcm.googleapis.com/fcm/send/live";
    const gone = "https://fcm.googleapis.com/fcm/send/gone";
    for (const endpoint of [live, gone]) {
      expect((await post(built.app, "/api/matches/demo/push/subscribe", { endpoint, keys })).statusCode).toBe(201);
    }
    await deliver(false);
    await deliver(true);
    await waitFor(() => sent.length === 1, 3000, "wicket push");
    expect(sent[0]).toMatchObject({
      endpoint: live,
      payload: { title: "Wicket! Virat Kohli", body: "bowled b Mitchell Starc · 0/1 (0.2 ov)", url: "/match/demo" },
    });
    await waitFor(async () => (await built.ctx.store.listPushSubscriptions("demo")).length === 1, 3000, "cleanup");
    await post(built.app, "/api/push/unsubscribe", { endpoint: live });
    expect(await built.ctx.store.listPushSubscriptions("demo")).toHaveLength(0);
  });
});

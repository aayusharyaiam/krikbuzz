import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BuiltApp } from "../src/app.js";
import { get, makeApp, post, signup } from "./helpers.js";

interface Fan {
  token: string;
  user: { id: string; name: string };
}

describe("predictions, locking and leaderboard", () => {
  let built: BuiltApp;
  let fanA: Fan;
  let fanB: Fan;
  let fanC: Fan;
  let fanD: Fan;

  const deliver = (runsOffBat: number) =>
    built.ctx.engine.applyDelivery("demo", {
      batter: "Test Batter",
      bowler: "Test Bowler",
      runsOffBat,
      extraType: null,
      wicket: false,
    });

  const predict = (fan: Fan, payload: Record<string, unknown>) =>
    post(built.app, "/api/matches/demo/predictions", payload, fan.token);

  const leaderboard = async () =>
    (await get(built.app, "/api/matches/demo/leaderboard")).json().leaderboard as Array<{
      userId: string;
      name: string;
      points: number;
      predictions: number;
      exact: number;
      rank: number;
    }>;

  beforeAll(async () => {
    built = await makeApp();
    fanA = await signup(built.app, "Asha", "asha@test.local");
    fanB = await signup(built.app, "Bilal", "bilal@test.local");
    fanC = await signup(built.app, "Chen", "chen@test.local");
    fanD = await signup(built.app, "Divya", "divya@test.local");
  });

  afterAll(async () => {
    await built.close();
  });

  it("requires auth and validates the bucket", async () => {
    const anon = await post(built.app, "/api/matches/demo/predictions", {
      innings: 1,
      over: 1,
      bucket: "6-10",
    });
    expect(anon.statusCode).toBe(401);

    const badBucket = await predict(fanA, { innings: 1, over: 1, bucket: "20+" });
    expect(badBucket.statusCode).toBe(400);
  });

  it("opens exactly one over before the innings starts and locks future overs", async () => {
    const future = await predict(fanA, { innings: 1, over: 2, bucket: "6-10" });
    expect(future.statusCode).toBe(409);
    expect(future.json().code).toBe("prediction_locked");

    const wrongInnings = await predict(fanA, { innings: 2, over: 1, bucket: "6-10" });
    expect(wrongInnings.statusCode).toBe(409);

    const open = await predict(fanA, { innings: 1, over: 1, bucket: "6-10" });
    expect(open.statusCode).toBe(201);
    expect(open.json().prediction).toMatchObject({
      innings: 1,
      over: 1,
      bucket: "6-10",
      scored: false,
      points: null,
      userId: fanA.user.id,
    });

    const duplicate = await predict(fanA, { innings: 1, over: 1, bucket: "0-5" });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().code).toBe("prediction_exists");

    expect((await predict(fanB, { innings: 1, over: 1, bucket: "11+" })).statusCode).toBe(201);
    expect((await predict(fanC, { innings: 1, over: 1, bucket: "0-5" })).statusCode).toBe(201);
  });

  it("locks the current over once its first ball is bowled and opens the next", async () => {
    await deliver(1); // over 1, ball 1

    const locked = await predict(fanD, { innings: 1, over: 1, bucket: "6-10" });
    expect(locked.statusCode).toBe(409);
    expect(locked.json().code).toBe("prediction_locked");

    // Over 2 is now the next over and is open before it starts.
    const next = await predict(fanA, { innings: 1, over: 2, bucket: "11+" });
    expect(next.statusCode).toBe(201);

    const tooFar = await predict(fanD, { innings: 1, over: 3, bucket: "6-10" });
    expect(tooFar.statusCode).toBe(409);
  });

  it("scores 10 for exact, 3 for adjacent, 0 otherwise once the over completes", async () => {
    // Over 1 finishes on 1 + 1 + 4 + 0 + 0 + 2 = 8 runs -> bucket "6-10".
    for (const runs of [1, 4, 0, 0, 2]) await deliver(runs);

    const state = (await built.ctx.store.getMatchState("demo"))!;
    expect(state.currentOver).toBe(2);
    expect(state.score).toMatchObject({ runs: 8, wickets: 0, overs: "1.0", legalBalls: 6 });

    const rows = await leaderboard();
    const byName = new Map(rows.map((row) => [row.name, row]));
    expect(byName.get("Asha")).toMatchObject({ points: 10, exact: 1, predictions: 1, rank: 1 });
    expect(byName.get("Bilal")).toMatchObject({ points: 3, exact: 0, rank: 2 });
    // 0-5 is adjacent to the actual 6-10 bucket, so Chen also earns 3.
    expect(byName.get("Chen")).toMatchObject({ points: 3, exact: 0, predictions: 1 });

    const response = await get(built.app, "/api/matches/demo/leaderboard");
    expect(response.json().entries).toEqual(response.json().leaderboard);
  });

  it("marks the prediction scored and keeps per-fan history", async () => {
    const mine = await get(built.app, "/api/matches/demo/predictions/me", fanA.token);
    expect(mine.statusCode).toBe(200);
    const predictions = mine.json().predictions as Array<Record<string, unknown>>;
    expect(predictions).toHaveLength(2);
    const first = predictions.find((prediction) => prediction.over === 1)!;
    expect(first).toMatchObject({ bucket: "6-10", points: 10, scored: true });
    const second = predictions.find((prediction) => prediction.over === 2)!;
    expect(second).toMatchObject({ bucket: "11+", points: null, scored: false });
  });

  it("does not allow a second prediction for the same over", async () => {
    const again = await predict(fanA, { innings: 1, over: 2, bucket: "0-5" });
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe("prediction_exists");
  });

  it("reopens only the immediate next over and scores over 2", async () => {
    // Start of over 2: over 2 open, over 3 locked.
    expect((await predict(fanD, { innings: 1, over: 3, bucket: "6-10" })).statusCode).toBe(409);
    expect((await predict(fanD, { innings: 1, over: 2, bucket: "0-5" })).statusCode).toBe(201);

    // Over 2: 6 + 0 + 1 + 0 + 4 + 1 = 12 -> "11+"
    for (const runs of [6, 0, 1, 0, 4, 1]) await deliver(runs);
    const state = (await built.ctx.store.getMatchState("demo"))!;
    expect(state.score).toMatchObject({ runs: 20, overs: "2.0" });

    const rows = await leaderboard();
    const byName = new Map(rows.map((row) => [row.name, row]));
    expect(byName.get("Asha")).toMatchObject({ points: 20, exact: 2, predictions: 2, rank: 1 });
    expect(byName.get("Bilal")).toMatchObject({ points: 3, rank: 2 });
    // Chen's 0-5 call in over 1 was adjacent (3 pts); Divya's 0-5 call against 12 was not (0 pts).
    expect(byName.get("Chen")).toMatchObject({ points: 3, predictions: 1 });
    expect(byName.get("Divya")).toMatchObject({ points: 0, predictions: 1 });

    // During over 3, fan D may predict over 4 but not over 3.
    await deliver(0);
    expect((await predict(fanD, { innings: 1, over: 3, bucket: "0-5" })).statusCode).toBe(409);
    expect((await predict(fanD, { innings: 1, over: 4, bucket: "6-10" })).statusCode).toBe(201);
  });
});

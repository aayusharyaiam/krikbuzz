import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { templateCommentary } from "../src/ai/commentary.js";
import { numbersAreGrounded } from "../src/ai/grounding.js";
import { RETAIN_BALL_CYCLES } from "../src/db/store.js";
import type { BuiltApp } from "../src/app.js";
import type { DeliveryInput } from "../src/game/engine.js";
import { get, makeApp, waitFor } from "./helpers.js";

describe("delivery engine: scorecard correctness", () => {
  let built: BuiltApp;

  const deliver = (input: Partial<DeliveryInput>) =>
    built.ctx.engine.applyDelivery("demo", {
      batter: "Test Batter",
      bowler: "Test Bowler",
      runsOffBat: 0,
      extraType: null,
      wicket: false,
      ...input,
    });

  beforeAll(async () => {
    built = await makeApp();
  });

  afterAll(async () => {
    await built.close();
  });

  it("counts only legal balls in overs and keeps the score snapshot correct", async () => {
    const wide = await deliver({ extraType: "wide" });
    expect(wide.ball).toMatchObject({
      seq: 1,
      legal: false,
      totalRuns: 1,
      extras: 1,
      runs: 0,
      over: 1,
      ballInOver: 0,
      score: { runs: 1, wickets: 0, overs: "0.0", legalBalls: 0, runRate: 0 },
    });

    const noball = await deliver({ extraType: "noball", runsOffBat: 4 });
    expect(noball.ball).toMatchObject({
      seq: 2,
      legal: false,
      totalRuns: 5,
      extras: 1,
      runs: 4,
      over: 1,
      ballInOver: 0,
      score: { runs: 6, wickets: 0, overs: "0.0", legalBalls: 0, runRate: 0 },
    });

    // Sanity: the two illegal deliveries did not advance the over.
    expect((await built.ctx.store.getMatchState("demo"))!.currentOver).toBe(1);

    const legal = [1, 0, 2, 4, 1, 1];
    const outcomes = [];
    for (const runs of legal) outcomes.push(await deliver({ runsOffBat: runs }));
    expect(outcomes.slice(0, 5).every((outcome) => !outcome.overCompleted)).toBe(true);
    expect(outcomes[5]!.overCompleted).toBe(true);

    const last = outcomes[5]!.ball;
    expect(last).toMatchObject({
      seq: 8,
      legal: true,
      over: 1,
      ballInOver: 6,
      score: { runs: 15, wickets: 0, overs: "1.0", legalBalls: 6, runRate: 15 },
    });

    const state = (await built.ctx.store.getMatchState("demo"))!;
    expect(state.currentOver).toBe(2);
    expect(state.score).toEqual({ runs: 15, wickets: 0, overs: "1.0", legalBalls: 6, runRate: 15 });
    expect(await built.ctx.store.getOverRuns("demo", 1, 1, 1)).toBe(15);
  });

  it("persists every delivery with a gap-free sequence and exposes it via the API", async () => {
    const response = await get(built.app, "/api/matches/demo/balls?since=0");
    expect(response.statusCode).toBe(200);
    const balls = response.json().balls;
    expect(balls).toHaveLength(8);
    expect(balls.map((ball: { seq: number }) => ball.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    const after3 = await get(built.app, "/api/matches/demo/balls?since=3");
    expect(after3.json().balls.map((ball: { seq: number }) => ball.seq)).toEqual([4, 5, 6, 7, 8]);

    expect(balls[0].score).toMatchObject({ runs: 1, overs: "0.0", legalBalls: 0 });
    expect(balls[7].score).toMatchObject({ runs: 15, overs: "1.0", legalBalls: 6 });
    expect(response.json().latestSeq).toBe(8);
  });

  it("records wickets and advances the over without counting illegal balls", async () => {
    const wicket = await deliver({ wicket: true, wicketType: "bowled", dismissed: "Test Batter" });
    expect(wicket.ball).toMatchObject({
      seq: 9,
      over: 2,
      ballInOver: 1,
      wicket: true,
      wicketType: "bowled",
      dismissed: "Test Batter",
      totalRuns: 0,
      score: { runs: 15, wickets: 1, overs: "1.1", legalBalls: 7 },
    });

    for (let i = 0; i < 5; i += 1) await deliver({ runsOffBat: 1 });
    const state = (await built.ctx.store.getMatchState("demo"))!;
    expect(state.score).toMatchObject({ runs: 20, wickets: 1, overs: "2.0", legalBalls: 12 });
    expect(state.currentOver).toBe(3);
  });

  it("stores grounded one-line commentary for every ball, off the live path", async () => {
    const balls = await waitFor(
      async () => {
        const all = await built.ctx.store.listBallsSince("demo", 0);
        return all.every((ball) => ball.commentary !== null) ? all : undefined;
      },
      3000,
      "commentary for every ball",
    );

    expect(balls.length).toBe(14);
    for (const ball of balls) {
      const text = ball.commentary!;
      expect(text.length).toBeGreaterThan(5);
      expect(text.length).toBeLessThanOrEqual(220);
      expect(text).not.toContain("\n");
      expect(numbersAreGrounded(text, ball)).toBe(true);
    }
    const wicketBall = balls.find((ball) => ball.wicket)!;
    expect(wicketBall.commentary).toContain("15/1");
    expect(wicketBall.commentary).toMatch(/Test Batter|Test Bowler/);

    // Template commentary is also unit-tested directly for its wording.
    const template = templateCommentary(wicketBall);
    expect(template).toContain("15/1");
    expect(template).toMatch(/WICKET!|Gone!|Breakthrough!/);
  });
});

describe("simulator lifecycle", () => {
  it("completes an innings, writes a 3-highlight summary, finishes the match and loops with rising seq", async () => {
    const built = await makeApp();
    const { simulator, store } = built.ctx;

    let completed = await store.getMatch("demo");
    for (let i = 0; i < 600 && completed?.status !== "completed"; i += 1) {
      await simulator.step(1);
      completed = await store.getMatch("demo");
    }
    expect(completed?.status).toBe("completed");
    expect(completed?.result).toMatch(/won by|tied/);

    const summaries = await waitFor(
      async () => {
        const list = await store.listSummaries("demo", 1);
        return list.length === 2 ? list : undefined;
      },
      4000,
      "two innings summaries",
    );
    for (const summary of summaries) {
      expect(summary.summary.length).toBeGreaterThan(20);
      expect(summary.highlights).toHaveLength(3);
      for (const highlight of summary.highlights) expect(highlight.length).toBeGreaterThan(10);
    }
    expect(summaries.map((summary) => summary.innings)).toEqual([1, 2]);

    const seqBefore = await store.maxSeq("demo");
    expect(seqBefore).toBeGreaterThan(20);

    // One more step after completion starts a new cycle; seq keeps increasing.
    const result = await simulator.step(1);
    expect(result.generated).toBe(1);
    expect(result.balls[0]!.seq).toBe(seqBefore + 1);

    const match = (await store.getMatch("demo"))!;
    expect(match.cycle).toBe(2);
    expect(match.status).toBe("live");
    expect(match.current_innings).toBe(1);
    const state = (await store.getMatchState("demo"))!;
    expect(state.score.runs).toBe(result.balls[0]!.score.runs);
    expect(state.score.legalBalls).toBeLessThanOrEqual(1);
    expect(state.innings?.battingTeam).toBe("India");

    // History is retained: replay from zero includes every cycle.
    expect(await store.listBallsSince("demo", 0)).toHaveLength(seqBefore + 1);

    await built.close();
  });

  it("prunes deliveries older than the retention window at cycle rollover", async () => {
    const built = await makeApp();
    const { simulator, store } = built.ctx;

    let match = await store.getMatch("demo");
    for (let i = 0; i < 600 && match?.status !== "completed"; i += 1) {
      await simulator.step(1);
      match = await store.getMatch("demo");
    }
    expect(match?.status).toBe("completed");
    await simulator.step(1); // rolls into cycle 2 and bowls its first ball

    const lastSeqInCycle2 = await store.maxSeq("demo");
    expect((await store.getMatch("demo"))?.cycle).toBe(2);

    // Jump ahead until cycle 1 falls out of the retention window but cycle 2 does not.
    for (let i = 2; i < RETAIN_BALL_CYCLES + 1; i += 1) await store.startNewCycle("demo");
    const latest = (await store.getMatch("demo"))!;
    expect(latest.cycle).toBe(RETAIN_BALL_CYCLES + 1);

    const retained = await store.listBallsSince("demo", 0);
    expect(retained.every((ball) => ball.cycle >= 2 && ball.cycle <= 2)).toBe(true);
    expect(retained.map((ball) => ball.seq)).toEqual([lastSeqInCycle2]);

    // Numbering still rises: the next delivery continues after the retained max seq.
    const next = await simulator.step(1);
    expect(next.balls[0]!.seq).toBe(lastSeqInCycle2 + 1);
    expect(next.balls[0]!.cycle).toBe(RETAIN_BALL_CYCLES + 1);

    await built.close();
  });

  it("drives the demo automatically with at least one ball every 3 seconds", async () => {
    const built = await makeApp({ simulator: true, ballIntervalMs: 500 });
    expect(built.ctx.simulator.isRunning).toBe(true);
    await waitFor(async () => (await built.ctx.store.maxSeq("demo")) >= 2, 3000, "automatic balls");
    await built.close();
    expect(built.ctx.simulator.isRunning).toBe(false);
  });
});

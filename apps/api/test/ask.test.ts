import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BuiltApp } from "../src/app.js";
import type { LlmClient } from "../src/ai/llm.js";
import { makeApp, post, signup } from "./helpers.js";

function numbersIn(text: string): string[] {
  return text.match(/\d+(?:\.\d+)?/g) ?? [];
}

describe("Ask the match — grounded answers and refusals", () => {
  let built: BuiltApp;

  const ask = (question: string) => post(built.app, "/api/matches/demo/ask", { question });

  const deliver = (
    runsOffBat: number,
    options: { batter?: string; bowler?: string; wicket?: boolean; wicketType?: string } = {},
  ) =>
    built.ctx.engine.applyDelivery("demo", {
      batter: options.batter ?? "Test Batter",
      bowler: options.bowler ?? "Test Bowler",
      runsOffBat,
      extraType: null,
      wicket: options.wicket ?? false,
      wicketType: options.wicketType ?? null,
    });

  beforeAll(async () => {
    built = await makeApp();
  });

  afterAll(async () => {
    await built.close();
  });

  it("refuses or states there is no data before any ball is bowled", async () => {
    const top = await ask("Who is the top scorer?");
    expect(top.statusCode).toBe(200);
    expect(top.json().answer).toContain("No runs have been scored yet");
    expect(top.json().grounded).toBe(true);

    const unknown = await ask("Who will win the World Cup?");
    expect(unknown.statusCode).toBe(200);
    expect(unknown.json().answer).toContain("stored data");
    expect(unknown.json().intent).toBe("unknown");

    const historical = await ask("Who won the 2011 Cricket World Cup?");
    expect(historical.statusCode).toBe(200);
    expect(historical.json().answer).toContain("stored data");
    expect(historical.json().intent).toBe("unknown");

    const empty = await ask("   ");
    expect(empty.statusCode).toBe(400);

    const tooLong = await ask("a".repeat(501));
    expect(tooLong.statusCode).toBe(400);
  });

  // Known match state built through the real engine:
  // Over 1: Virat Kohli 4,4,6,1,0,2 = 17 runs (2 fours, 1 six)
  // Over 2: Rohit Sharma 1,0,wicket; Suryakumar Yadav 4,2,0 = 7 runs
  // Over 3: six dots = 0 runs
  it("builds the known match state", async () => {
    for (const runs of [4, 4, 6, 1, 0, 2]) {
      await deliver(runs, { batter: "Virat Kohli", bowler: "Mitchell Starc" });
    }
    expect((await built.ctx.store.getMatchState("demo"))!.score).toMatchObject({
      runs: 17,
      wickets: 0,
      overs: "1.0",
    });

    await deliver(1, { batter: "Rohit Sharma", bowler: "Mitchell Starc" });
    await deliver(0, { batter: "Rohit Sharma", bowler: "Mitchell Starc" });
    await deliver(0, {
      batter: "Rohit Sharma",
      bowler: "Mitchell Starc",
      wicket: true,
      wicketType: "bowled",
    });
    await deliver(4, { batter: "Suryakumar Yadav", bowler: "Mitchell Starc" });
    await deliver(2, { batter: "Suryakumar Yadav", bowler: "Mitchell Starc" });
    await deliver(0, { batter: "Suryakumar Yadav", bowler: "Mitchell Starc" });

    const fan = await signup(built.app, "Predictor", "predictor-ask@test.local");
    const prediction = await post(
      built.app,
      "/api/matches/demo/predictions",
      { innings: 1, over: 3, bucket: "0-5" },
      fan.token,
    );
    expect(prediction.statusCode).toBe(201);
    for (let i = 0; i < 6; i += 1) {
      await deliver(0, { batter: "Suryakumar Yadav", bowler: "Adam Zampa" });
    }

    const state = (await built.ctx.store.getMatchState("demo"))!;
    expect(state.score).toMatchObject({ runs: 24, wickets: 1, overs: "3.0", runRate: 8 });
  });

  it("answers the score question with the stored numbers", async () => {
    const response = await ask("What is the score?");
    expect(response.statusCode).toBe(200);
    const { answer, intent, grounded } = response.json();
    expect(intent).toBe("score");
    expect(grounded).toBe(true);
    expect(answer).toBe("India are 24/1 after 3.0 overs, scoring at 8 runs per over.");
  });

  it("answers who is the top scorer from batting data", async () => {
    const response = await ask("Who is the top scorer?");
    const { answer, intent } = response.json();
    expect(intent).toBe("top_scorer");
    expect(answer).toContain("Virat Kohli");
    expect(answer).toContain("17 runs from 6 balls");
    expect(answer).toContain("2 fours and 1 six");
    // Every number comes from the stored scorecard.
    expect(numbersIn(answer).every((n) => ["17", "6", "2", "1"].includes(n))).toBe(true);
  });

  it("answers wickets, run rate, last over, last wicket and boundaries", async () => {
    expect((await ask("How many wickets have fallen?")).json().answer).toBe(
      "India have lost 1 wicket after 3.0 overs.",
    );
    expect((await ask("What is the run rate?")).json().answer).toContain("8 runs per over");
    expect((await ask("How many runs were scored in the last over?")).json().answer).toBe(
      "Over 3 went for 0 runs.",
    );
    expect((await ask("Who got out last?")).json().answer).toBe(
      "Rohit Sharma was dismissed bowled off Mitchell Starc, at 18/1.",
    );
    const boundaries = (await ask("How many fours and sixes have been hit?")).json();
    expect(boundaries.intent).toBe("boundaries");
    expect(boundaries.answer).toBe("3 fours and 1 six have been hit in this innings.");
  });

  it("answers best bowler and individual player stats from stored data", async () => {
    const bowler = (await ask("Who is the best bowler?")).json();
    expect(bowler.intent).toBe("best_bowler");
    expect(bowler.answer).toBe(
      "Mitchell Starc leads the bowling with 1 wicket for 24 runs from 2.0 overs.",
    );

    const virat = (await ask("How many runs did Virat Kohli score?")).json();
    expect(virat.intent).toBe("player_batting");
    expect(virat.answer).toBe("Virat Kohli has 17 runs from 6 balls (2 fours, 1 six) in this match.");

    const rohit = (await ask("How many runs did Rohit Sharma score?")).json();
    expect(rohit.answer).toBe("Rohit Sharma has 1 run from 3 balls (0 fours, 0 sixes) in this match.");

    const starc = (await ask("How many wickets did Mitchell Starc take?")).json();
    expect(starc.intent).toBe("player_bowling");
    expect(starc.answer).toBe("Mitchell Starc has taken 1 wicket for 24 runs from 2.0 overs.");

    const zampa = (await ask("How many wickets did Adam Zampa take?")).json();
    expect(zampa.answer).toBe("Adam Zampa has taken 0 wickets for 0 runs from 1.0 overs.");

    const unknownPlayer = (await ask("How many runs did Brian Lara score?")).json();
    expect(unknownPlayer.intent).toBe("unknown");
    // Refuses rather than inventing a player or fobbing the fan off.
    expect(unknownPlayer.answer).toContain("I can only answer from this match's stored data");
  });

  it("answers the fan leaderboard from scored predictions", async () => {
    const response = await ask("Who is top of the leaderboard?");
    const { answer, intent } = response.json();
    expect(intent).toBe("leaderboard");
    expect(answer).toBe(
      "Predictor leads the fan leaderboard with 10 points from 1 scored prediction, including 1 exact bucket.",
    );
  });

  it("refuses questions the stored data cannot answer", async () => {
    for (const question of [
      "Who will win the World Cup?",
      "What is the weather in Mumbai?",
      "What will the score be after 20 overs?",
      "Tell me a joke",
    ]) {
      const response = await ask(question);
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.intent).toBe("unknown");
      expect(body.grounded).toBe(true);
      expect(body.answer).toContain("I can only answer from this match's stored data");
      expect(numbersIn(body.answer)).toEqual([]);
    }
  });

  it("never asks the classifier to rescue out-of-scope questions", async () => {
    let classifierCalls = 0;
    const classifier: LlmClient = {
      enabled: true,
      provider: "test",
      model: "test-classifier",
      async complete() {
        classifierCalls += 1;
        return "result";
      },
    };
    const withLlm = await makeApp({ llm: classifier });
    try {
      const response = await post(withLlm.app, "/api/matches/demo/ask", {
        question: "Who won the 2011 Cricket World Cup?",
      });
      const body = response.json();
      expect(body.intent).toBe("unknown");
      expect(body.answer).toContain("I can only answer from this match's stored data");
      expect(classifierCalls).toBe(0);
    } finally {
      await withLlm.close();
    }
  });
});

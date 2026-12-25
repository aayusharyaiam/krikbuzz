import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { commentaryIsGrounded, isFaithfulRephrase, numbersAreGrounded } from "../src/ai/grounding.js";
import type { LlmClient, LlmOptions } from "../src/ai/llm.js";
import type { BuiltApp } from "../src/app.js";
import { makeApp, post, signup, waitFor } from "./helpers.js";

/** A controllable stand-in for a real provider (Groq/OpenRouter/Gemini). */
class FakeLlm implements LlmClient {
  readonly enabled = true;
  readonly provider = "fake";
  readonly model = "fake-1";
  mode: "bad" | "good" = "bad";
  calls: Array<{ system: string; user: string }> = [];

  async complete(system: string, user: string, _options?: LlmOptions): Promise<string | null> {
    this.calls.push({ system, user });
    if (system.includes("moderator")) return this.mode === "bad" ? "ABUSE" : "SAFE";
    if (system.includes("commentator")) {
      const balls = JSON.parse(user) as { id: number; batter: string }[];
      if (this.mode === "bad") return balls.map(({ id }) => `${id}|SIX! That went 999 metres into the stands.`).join("\n");
      return balls.map(({ id, batter }) => `${id}|${batter} keeps the scoreboard ticking.`).join("\n");
    }
    if (system.includes("match analyst")) {
      if (this.mode === "bad") return "The top scorer has 999 runs.";
      return "Virat Kohli leads the way with 4 runs from 1 ball, including 1 four and 0 sixes.";
    }
    if (system.includes("Classify")) return "unknown";
    if (system.includes("cricket writer")) return "1|The innings is done.";
    return null;
  }
}

describe("AI guardrails", () => {
  let built: BuiltApp;
  let fake: FakeLlm;
  let fan: { token: string; user: { id: string; name: string } };

  beforeAll(async () => {
    fake = new FakeLlm();
    built = await makeApp({ llm: fake });
    // Model commentary is only requested while someone is watching.
    built.ctx.hub.add("demo", { send() {}, close() {}, bufferedAmount: () => 0, isOpen: () => true });
    built.ctx.commentary["intervalMs" as never] = 0 as never;
    fan = await signup(built.app, "Guardrail Fan", "guardrail@test.local");
    await built.ctx.engine.applyDelivery("demo", {
      batter: "Virat Kohli",
      bowler: "Mitchell Starc",
      runsOffBat: 4,
      extraType: null,
      wicket: false,
    });
  });

  afterAll(async () => {
    await built.close();
  });

  it("extracts and checks numbers against grounded facts", () => {
    const facts = { runs: 4, overs: "1.0", runRate: 4 };
    expect(numbersAreGrounded("Virat Kohli has 4 runs after 1.0 overs.", facts)).toBe(true);
    expect(numbersAreGrounded("Virat Kohli has 999 runs.", facts)).toBe(false);
    expect(numbersAreGrounded("He is scoring at 4 runs per over.", facts)).toBe(true);
  });

  it("rejects rephrases that move, swap, spell out or negate facts", () => {
    const verified = "Virat Kohli has 45 runs from 30 balls. With the ball: 1 wicket for 9 runs.";
    const ok = "Virat Kohli has made 45 from 30 balls, and also has 1 wicket for 9 runs.";
    expect(isFaithfulRephrase(ok, verified)).toBe(true);
    for (const wrong of [
      "Virat Kohli has 30 runs from 45 balls, plus 1 wicket for 9 runs.",
      "Virat Kohli has 45 runs from 30 balls, plus 1 wicket for 9 runs, a fine half-century.",
      "Rohit Sharma has 45 runs from 30 balls, plus 1 wicket for 9 runs.",
      "Virat Kohli, better than Sachin, has 45 runs from 30 balls, plus 1 wicket for 9 runs.",
      "Virat Kohli has not made 45 runs from 30 balls, nor 1 wicket for 9 runs.",
    ]) {
      expect(isFaithfulRephrase(wrong, verified), wrong).toBe(false);
    }
    const out = "Virat Kohli was dismissed caught off Mitchell Starc, at 50/2.";
    expect(isFaithfulRephrase("Mitchell Starc was dismissed caught off Virat Kohli, at 50/2.", out)).toBe(false);
  });

  it("rejects commentary that contradicts or embroiders the ball", async () => {
    const ball = (await built.ctx.store.listBallsSince("demo", 0))[0]!;
    expect(commentaryIsGrounded("Kohli puts Starc away for four!", ball)).toBe(true);
    for (const wrong of [
      "Kohli smashes Starc for six!",
      "Kohli is caught off Starc!",
      "Kohli drives Starc through the covers past extra cover for four.",
      "Steve Smith puts Starc away for four!",
      "Kohli moves to 40 runs with that four.",
      "Wide from Starc, and Kohli lets it go.",
    ]) {
      expect(commentaryIsGrounded(wrong, ball), wrong).toBe(false);
    }
  });

  it("rejects an ungrounded LLM answer and falls back to the grounded template", async () => {
    expect(fake.mode).toBe("bad");
    const response = await post(built.app, "/api/matches/demo/ask", { question: "Who is the top scorer?" });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.answer).not.toContain("999");
    expect(body.answer).toBe(
      "Virat Kohli is the top scorer with 4 runs from 1 ball, including 1 four and 0 sixes.",
    );
    expect(body.intent).toBe("top_scorer");
    expect(fake.calls.some((call) => call.system.includes("match analyst"))).toBe(true);
  });

  it("rejects ungrounded LLM commentary and stores the grounded fallback", async () => {
    const ball = await waitFor(
      async () => {
        const stored = (await built.ctx.store.listBallsSince("demo", 0))[0];
        return stored?.commentary ? stored : undefined;
      },
      3000,
      "commentary",
    );
    expect(ball.commentary).not.toContain("999");
    expect(numbersAreGrounded(ball.commentary!, ball)).toBe(true);
  });

  it("blocks a message when the LLM moderator flags it", async () => {
    const response = await post(built.app, "/api/matches/demo/chat", { text: "hello everyone" }, fan.token);
    expect(response.statusCode).toBe(422);
    expect(response.json().error).toContain("AI moderation");
    expect(fake.calls.some((call) => call.system.includes("moderator"))).toBe(true);
  });

  it("accepts grounded LLM output and safe messages when the model behaves", async () => {
    fake.mode = "good";

    const ask = await post(built.app, "/api/matches/demo/ask", { question: "Who is the top scorer?" });
    expect(ask.json().answer).toBe(
      "Virat Kohli leads the way with 4 runs from 1 ball, including 1 four and 0 sixes.",
    );
    expect(ask.json().grounded).toBe(true);

    const chat = await post(built.app, "/api/matches/demo/chat", { text: "Great start!" }, fan.token);
    expect(chat.statusCode).toBe(201);

    await built.ctx.engine.applyDelivery("demo", {
      batter: "Virat Kohli",
      bowler: "Mitchell Starc",
      runsOffBat: 1,
      extraType: null,
      wicket: false,
    });
    const second = await waitFor(
      async () => {
        const balls = await built.ctx.store.listBallsSince("demo", 0);
        return balls[1]?.commentarySource === "ai" ? balls[1] : undefined;
      },
      3000,
      "second commentary",
    );
    expect(second.commentary).toBe("Virat Kohli keeps the scoreboard ticking.");
  });
});

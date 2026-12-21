import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { numbersAreGrounded, type LlmClient, type LlmOptions } from "../src/ai/llm.js";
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
      if (this.mode === "bad") return "SIX! That went 999 metres into the stands.";
      const ball = JSON.parse(user) as { batter: string };
      return `${ball.batter} finds the gap.`;
    }
    if (system.includes("match analyst")) {
      if (this.mode === "bad") return "The top scorer has 999 runs.";
      return "Virat Kohli is the top scorer with 4 runs.";
    }
    if (system.includes("Classify")) return "unknown";
    if (system.includes("cricket analyst")) return "The innings is done.";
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
    expect(ask.json().answer).toBe("Virat Kohli is the top scorer with 4 runs.");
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
        return balls.length >= 2 && balls[1]!.commentary ? balls[1]! : undefined;
      },
      3000,
      "second commentary",
    );
    expect(second.commentary).toBe("Virat Kohli finds the gap.");
  });
});

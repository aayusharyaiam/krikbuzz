import type { InningsCard } from "@krikbuzz/shared";
import { expect, it } from "vitest";
import { applyBallToCards } from "../../web/src/lib/scorecard.js";
import { get, makeApp } from "./helpers.js";

const byName = (cards: InningsCard[]) =>
  cards.map((card) => ({
    ...card,
    batting: [...card.batting].sort((a, b) => a.name.localeCompare(b.name)),
    bowling: [...card.bowling].sort((a, b) => a.name.localeCompare(b.name)),
  }));

it("the client's ball-by-ball scorecard equals the server's for a whole match", async () => {
  const built = await makeApp();
  try {
    let cards: InningsCard[] = [];
    let runs = 0;
    let extras = 0;
    while ((await built.ctx.store.getMatch("demo"))!.status !== "completed") {
      const { balls } = await built.ctx.simulator.step(1);
      for (const ball of balls) {
        cards = applyBallToCards(cards, ball, ball.innings === 1 ? "India" : "Australia");
        runs += ball.totalRuns;
        extras += ball.extras;
      }
    }
    const { scorecard } = (await get(built.app, "/api/matches/demo/state")).json();
    expect(scorecard).toHaveLength(2);
    expect(byName(cards)).toEqual(byName(scorecard));
    // Batters plus extras, and the runs bowlers conceded, both add up to the total.
    const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
    expect(sum(cards.flatMap((card) => card.batting.map((row) => row.runs))) + extras).toBe(runs);
    expect(sum(cards.flatMap((card) => card.bowling.map((row) => row.runs)))).toBe(runs);
    // Nobody bowls more than four overs in a T20.
    for (const row of cards.flatMap((card) => card.bowling)) expect(row.legalBalls).toBeLessThanOrEqual(24);
  } finally {
    await built.close();
  }
});

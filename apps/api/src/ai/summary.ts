import { formatOvers, runRate, type InningsSummary } from "@krikbuzz/shared";
import type { Store } from "../db/store.js";
import type { Hub } from "../realtime/hub.js";
import { cleanOneLine, numbersAreGrounded, type LlmClient } from "./llm.js";

const SUMMARY_SYSTEM = `You are a cricket analyst writing an innings summary.
Rewrite the verified summary in at most two sentences using ONLY the numbers and names in FACTS.
Do not add any statistic, prediction or player that is not in FACTS.
No emojis, no markdown.`;

function count(n: number, singular: string, plural = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

export interface SummaryInput {
  matchId: string;
  cycle: number;
  innings: number;
}

/**
 * Innings summary with three highlights (G2). Deterministic by default; the
 * optional LLM rephrase is guarded by the same numeric check as Ask the match.
 */
export class SummaryService {
  private stopped = false;

  constructor(
    private readonly store: Store,
    private readonly hub: Hub,
    private readonly llm: LlmClient,
  ) {}

  stop(): void {
    this.stopped = true;
  }

  generate(input: SummaryInput): void {
    if (this.stopped) return;
    setImmediate(() => {
      if (this.stopped) return;
      void this.run(input).catch((error) => {
        if (!this.stopped) console.error("[summary] generation failed", error);
      });
    });
  }

  private async run({ matchId, cycle, innings: inningsNumber }: SummaryInput): Promise<void> {
    if (this.stopped) return;
    const existing = await this.store.listSummaries(matchId, cycle);
    if (existing.some((summary) => summary.innings === inningsNumber)) return;

    const [match, innings, batting, bowling, overScores] = await Promise.all([
      this.store.getMatch(matchId),
      this.store.getInnings(matchId, cycle, inningsNumber),
      this.store.getBattingCard(matchId, cycle, inningsNumber),
      this.store.getBowlingCard(matchId, cycle, inningsNumber),
      this.store.getOverScores(matchId, cycle, inningsNumber),
    ]);
    if (!match || !innings) return;

    const top = batting[0] ?? null;
    const bowler = bowling[0] ?? null;
    const fours = batting.reduce((sum, row) => sum + row.fours, 0);
    const sixes = batting.reduce((sum, row) => sum + row.sixes, 0);
    const lastFive = overScores.slice(-5).reduce((sum, row) => sum + row.runs, 0);
    const rr = runRate(innings.runs, innings.legal_balls);
    const overs = formatOvers(innings.legal_balls);

    const highlights: string[] = [];
    if (top && top.balls > 0) {
      highlights.push(
        `${top.name} top-scored with ${count(top.runs, "run")} from ${count(top.balls, "ball")} (${count(top.fours, "four")}, ${count(top.sixes, "six", "sixes")}).`,
      );
    } else {
      highlights.push(`${innings.batting_team} did not score a run off the bat.`);
    }
    if (bowler) {
      if (bowler.wickets > 0) {
        highlights.push(
          `${bowler.name} led the attack with ${count(bowler.wickets, "wicket")} for ${count(bowler.runs, "run")} from ${formatOvers(bowler.legalBalls)} overs.`,
        );
      } else {
        highlights.push(
          `${bowler.name} was the pick of the bowlers, conceding ${count(bowler.runs, "run")} from ${formatOvers(bowler.legalBalls)} overs.`,
        );
      }
    } else {
      highlights.push("No bowler completed a delivery in this innings.");
    }
    highlights.push(
      `${count(fours, "four")} and ${count(sixes, "six", "sixes")} were hit, and the last 5 overs produced ${count(lastFive, "run")}.`,
    );

    let summary: string;
    if (inningsNumber === 2 && innings.target !== null && innings.runs >= innings.target) {
      summary = `${innings.batting_team} chased down ${innings.target}, finishing on ${innings.runs}/${innings.wickets} in ${overs} overs at ${rr} an over.`;
    } else {
      summary = `${innings.batting_team} ${inningsNumber === 1 ? "posted" : "finished on"} ${innings.runs}/${innings.wickets} in ${overs} overs at ${rr} an over.`;
    }

    const facts = {
      battingTeam: innings.batting_team,
      runs: innings.runs,
      wickets: innings.wickets,
      overs,
      runRate: rr,
      target: innings.target,
      topScorer: top
        ? { name: top.name, runs: top.runs, balls: top.balls, fours: top.fours, sixes: top.sixes }
        : null,
      bowler: bowler
        ? {
            name: bowler.name,
            wickets: bowler.wickets,
            runs: bowler.runs,
            legalBalls: bowler.legalBalls,
            overs: formatOvers(bowler.legalBalls),
          }
        : null,
      boundaries: { fours, sixes },
      lastFiveOversRuns: lastFive,
      highlights,
      summary,
    };

    if (this.llm.enabled) {
      const rephrased = cleanOneLine(
        await this.llm.complete(
          SUMMARY_SYSTEM,
          `FACTS:\n${JSON.stringify(facts)}\n\nVERIFIED SUMMARY:\n${summary}`,
          { maxTokens: 220, temperature: 0.3, background: true },
        ),
      );
      if (
        rephrased &&
        rephrased.length <= 400 &&
        /[.!?]["')\]]?$/.test(rephrased) &&
        numbersAreGrounded(rephrased, facts)
      ) {
        summary = rephrased;
      }
    }

    // Re-check in case a concurrent call generated it while we awaited the model.
    if (
      this.stopped ||
      (await this.store.listSummaries(matchId, cycle)).some((item) => item.innings === inningsNumber)
    ) {
      return;
    }

    const saved: InningsSummary = await this.store.insertSummary({
      matchId,
      cycle,
      innings: inningsNumber,
      summary,
      highlights: highlights.slice(0, 3),
    });
    if (this.stopped) return;
    this.hub.publish(matchId, { type: "innings_summary", matchId, summary: saved });
  }
}

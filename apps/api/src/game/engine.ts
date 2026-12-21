import type { Ball, ExtraType, MatchState, Prediction } from "@krikbuzz/shared";
import type { CommentaryService } from "../ai/commentary.js";
import type { SummaryService } from "../ai/summary.js";
import type { MatchRow, Store } from "../db/store.js";
import { AppError } from "../errors.js";
import type { Hub } from "../realtime/hub.js";

export interface DeliveryInput {
  batter: string;
  bowler: string;
  /** Runs scored off the bat (ignored for wides). */
  runsOffBat: number;
  extraType: ExtraType;
  wicket: boolean;
  wicketType?: string | null;
  dismissed?: string | null;
}

export interface DeliveryOutcome {
  ball: Ball;
  overNumber: number;
  inningsNumber: number;
  overCompleted: boolean;
  inningsCompleted: boolean;
  matchCompleted: boolean;
  scored: { runs: number; bucket: string; results: { userId: string; name: string; bucket: string; points: number }[] } | null;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * Applies one delivery atomically: sequence number, ball row, innings
 * aggregates, over/innings/match transitions and prediction scoring all commit
 * together. Realtime messages are emitted only after the commit.
 */
export class Engine {
  constructor(
    private readonly store: Store,
    private readonly hub: Hub,
    private readonly commentary: CommentaryService,
    private readonly summaries: SummaryService,
  ) {}

  applyDelivery(matchId: string, input: DeliveryInput): DeliveryOutcome {
    const outcome = this.store.transaction(() => {
      const match = this.store.getMatch(matchId);
      if (!match) throw new AppError(404, "Match not found");
      if (match.status === "completed") throw new AppError(409, "Match is completed");

      const innings = this.store.getInnings(matchId, match.cycle, match.current_innings);
      if (!innings || innings.status !== "live") throw new AppError(409, "No live innings");

      const legal = input.extraType === null;
      const runsBatter = input.extraType === "wide" ? 0 : input.runsOffBat;
      const extras =
        input.extraType === "wide"
          ? 1 + input.runsOffBat
          : input.extraType === "noball"
            ? 1
            : 0;
      const totalRuns = runsBatter + extras;
      const wicket = input.wicket === true;

      const newRuns = innings.runs + totalRuns;
      const newWickets = innings.wickets + (wicket ? 1 : 0);
      const newLegalBalls = innings.legal_balls + (legal ? 1 : 0);
      const over = match.current_over;
      const ballsBeforeThisOver = innings.legal_balls % 6;
      const ballInOver = legal ? ballsBeforeThisOver + 1 : ballsBeforeThisOver;

      const overCompleted = legal && newLegalBalls % 6 === 0;
      const oversFinished = newLegalBalls >= match.format_overs * 6;
      const allOut = newWickets >= 10;
      const targetReached =
        innings.innings === 2 && innings.target !== null && newRuns >= innings.target;
      const inningsCompleted = oversFinished || allOut || targetReached;

      const seq = this.store.maxSeq(matchId) + 1;
      const createdAt = new Date().toISOString();

      const ball = this.store.insertBall({
        matchId,
        seq,
        cycle: match.cycle,
        innings: innings.innings,
        over,
        ballInOver,
        legal,
        batter: input.batter,
        bowler: input.bowler,
        runsBatter,
        extras,
        extraType: input.extraType,
        totalRuns,
        wicket,
        wicketType: wicket ? (input.wicketType ?? "caught") : null,
        dismissed: wicket ? (input.dismissed ?? input.batter) : null,
        scoreRuns: newRuns,
        scoreWickets: newWickets,
        scoreLegalBalls: newLegalBalls,
        createdAt,
      });

      this.store.updateInnings(matchId, match.cycle, innings.innings, {
        runs: newRuns,
        wickets: newWickets,
        legalBalls: newLegalBalls,
        status: inningsCompleted ? "completed" : "live",
      });

      let matchCompleted = false;
      let result: string | null = null;
      let nextOver = overCompleted ? over + 1 : over;

      if (inningsCompleted && innings.innings === 1) {
        this.store.createInnings({
          matchId,
          cycle: match.cycle,
          innings: 2,
          battingTeam: innings.bowling_team,
          bowlingTeam: innings.batting_team,
          target: newRuns + 1,
        });
        nextOver = 1;
        this.store.updateMatchProgress(matchId, {
          currentInnings: 2,
          currentOver: 1,
          status: "live",
          result: null,
        });
      } else if (inningsCompleted && innings.innings === 2) {
        matchCompleted = true;
        result = this.computeResult(match, innings.target ?? newRuns + 1, newRuns, newWickets);
        this.store.updateMatchProgress(matchId, {
          currentInnings: 2,
          currentOver: over,
          status: "completed",
          result,
        });
      } else {
        this.store.updateMatchProgress(matchId, {
          currentInnings: match.current_innings,
          currentOver: nextOver,
          status: "live",
          result: null,
        });
      }

      // Score the over once it is complete, or the final partial over when an
      // innings ends early (all out / target reached).
      const scored =
        overCompleted || inningsCompleted
          ? this.store.scoreOver(matchId, match.cycle, innings.innings, over)
          : null;

      return {
        ball,
        overNumber: over,
        inningsNumber: innings.innings,
        overCompleted,
        inningsCompleted,
        matchCompleted,
        scored: scored
          ? { runs: scored.runs, bucket: scored.bucket, results: scored.results }
          : null,
        inningsEnded: inningsCompleted ? innings.innings : null,
        cycle: match.cycle,
      };
    });

    // Commit is done: publish the ball first, then derived events.
    this.hub.publish(matchId, { type: "ball", ...outcome.ball });

    if (outcome.scored && outcome.scored.results.length > 0) {
      this.hub.publish(matchId, {
        type: "prediction_result",
        matchId,
        innings: outcome.inningsNumber,
        over: outcome.overNumber,
        runs: outcome.scored.runs,
        bucket: outcome.scored.bucket as Prediction["bucket"],
        results: outcome.scored.results as {
          userId: string;
          name: string;
          bucket: Prediction["bucket"];
          points: number;
        }[],
      });
      this.hub.publish(matchId, {
        type: "leaderboard",
        matchId,
        entries: this.store.leaderboard(matchId),
      });
    }

    if (outcome.inningsEnded) {
      this.publishState(matchId);
      this.summaries.generate({
        matchId,
        cycle: outcome.cycle,
        innings: outcome.inningsEnded,
      });
    }

    // Commentary is generated after the ball is already on the wire.
    this.commentary.enqueue(outcome.ball);

    return outcome;
  }

  private computeResult(match: MatchRow, target: number, newRuns: number, newWickets: number): string {
    const innings = this.store.getInnings(match.id, match.cycle, 2);
    if (!innings) return "Match complete";
    const firstInnings = this.store.getInnings(match.id, match.cycle, 1);
    const firstRuns = firstInnings?.runs ?? target - 1;

    if (newRuns >= target) {
      return `${innings.batting_team} won by ${plural(10 - newWickets, "wicket")}`;
    }
    if (newRuns === firstRuns) {
      return "Match tied";
    }
    return `${innings.bowling_team} won by ${plural(firstRuns - newRuns, "run")}`;
  }

  /** Publish a fresh snapshot (used after innings/match transitions). */
  publishState(matchId: string): MatchState | null {
    const state = this.store.getMatchState(matchId);
    if (state) this.hub.publish(matchId, { type: "match_state", matchId, state });
    return state;
  }

  /** Loop the demo: keep seq increasing, start a new cycle. */
  resetCycle(matchId: string): MatchState {
    const match = this.store.startNewCycle(matchId);
    const state = this.store.getMatchState(matchId)!;
    this.hub.publish(matchId, { type: "match_reset", matchId, cycle: match.cycle, state });
    return state;
  }
}

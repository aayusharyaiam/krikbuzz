import type { Ball, ExtraType, MatchState, Prediction } from "@krikbuzz/shared";
import type { CommentaryService } from "../ai/commentary.js";
import type { PushService } from "../push/push.js";
import type { SummaryService } from "../ai/summary.js";
import type { InningsRow, MatchRow, Store } from "../db/store.js";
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

/** What a delivery changes about who bats and bowls next. */
export interface DeliveryFacts {
  runs: number;
  wicket: boolean;
  overCompleted: boolean;
  ended: boolean;
}

export interface DeliveryOutcome {
  ball: Ball;
  overNumber: number;
  inningsNumber: number;
  overCompleted: boolean;
  inningsCompleted: boolean;
  matchCompleted: boolean;
  /** Innings number that just ended, or null. */
  inningsEnded: number | null;
  cycle: number;
  /** Who faces and bowls the next ball, when the simulator knows. */
  batting?: MatchState["batting"];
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
    private readonly push: PushService,
  ) {}

  async applyDelivery(matchId: string, input: DeliveryInput): Promise<DeliveryOutcome> {
    const outcome = await this.commitDelivery(matchId, input);
    await this.announce(outcome);
    return outcome;
  }

  /**
   * Persist one delivery without telling anyone. Joins the caller's
   * transaction when there is one; the caller must then `announce` after it
   * commits, so fans never see a ball that could still roll back.
   */
  commitDelivery(
    matchId: string,
    input: DeliveryInput,
    beforeBall?: (facts: DeliveryFacts) => Promise<void>,
  ): Promise<DeliveryOutcome> {
    return this.store.transaction(async () => {
      // Row lock serialises concurrent deliveries across API instances.
      const match = await this.store.getMatchForUpdate(matchId);
      if (!match) throw new AppError(404, "Match not found");
      if (match.status === "completed") throw new AppError(409, "Match is completed");

      const innings = await this.store.getInnings(matchId, match.cycle, match.current_innings);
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

      await this.store.updateInnings(matchId, match.cycle, innings.innings, {
        runs: newRuns,
        wickets: newWickets,
        legalBalls: newLegalBalls,
        status: inningsCompleted ? "completed" : "live",
      });

      let matchCompleted = false;
      let result: string | null = null;
      const nextOver = overCompleted ? over + 1 : over;

      if (inningsCompleted && innings.innings === 1) {
        await this.store.createInnings({
          matchId,
          cycle: match.cycle,
          innings: 2,
          battingTeam: innings.bowling_team,
          bowlingTeam: innings.batting_team,
          target: newRuns + 1,
        });
        await this.store.updateMatchProgress(matchId, {
          currentInnings: 2,
          currentOver: 1,
          status: "live",
          result: null,
        });
      } else if (inningsCompleted && innings.innings === 2) {
        matchCompleted = true;
        result = await this.computeResult(match, innings, innings.target ?? newRuns + 1, newRuns, newWickets);
        await this.store.updateMatchProgress(matchId, {
          currentInnings: 2,
          currentOver: over,
          status: "completed",
          result,
        });
      } else {
        await this.store.updateMatchProgress(matchId, {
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
          ? await this.store.scoreOver(matchId, match.cycle, innings.innings, over, totalRuns)
          : null;
      await beforeBall?.({ runs: runsBatter, wicket, overCompleted, ended: inningsCompleted });

      // The ball goes in last. It is all one transaction, so order does not
      // affect correctness, but it leaves only this write and the commit
      // between the moment the ball exists and the moment fans get it.
      const seq = (await this.store.maxSeq(matchId)) + 1;
      const createdAt = new Date().toISOString();

      const ball = await this.store.insertBall({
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
  }

  /** Broadcast a committed delivery: the ball first, then derived events. */
  async announce(outcome: DeliveryOutcome): Promise<void> {
    const matchId = outcome.ball.matchId;
    this.hub.publish(matchId, { type: "ball", ...outcome.ball, ...(outcome.batting ? { batting: outcome.batting } : {}) });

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
        entries: await this.store.leaderboard(matchId),
      });
    }

    if (outcome.inningsEnded) {
      await this.publishState(matchId);
      this.summaries.generate({
        matchId,
        cycle: outcome.cycle,
        innings: outcome.inningsEnded,
      });
    }

    // Commentary is generated after the ball is already on the wire.
    this.commentary.enqueue(outcome.ball);
    if (outcome.ball.wicket) this.push.notifyWicket(outcome.ball);
  }

  private async computeResult(
    match: MatchRow,
    secondInnings: InningsRow,
    target: number,
    newRuns: number,
    newWickets: number,
  ): Promise<string> {
    const firstInnings = await this.store.getInnings(match.id, match.cycle, 1);
    const firstRuns = firstInnings?.runs ?? target - 1;

    if (newRuns >= target) {
      return `${secondInnings.batting_team} won by ${plural(10 - newWickets, "wicket")}`;
    }
    if (newRuns === firstRuns) {
      return "Match tied";
    }
    return `${secondInnings.bowling_team} won by ${plural(firstRuns - newRuns, "run")}`;
  }

  /** Publish a fresh snapshot (used after innings/match transitions). */
  async publishState(matchId: string): Promise<MatchState | null> {
    const state = await this.store.getMatchState(matchId);
    if (state) this.hub.publish(matchId, { type: "match_state", matchId, state });
    return state;
  }

  /** Loop the demo: keep seq increasing, start a new cycle. */
  async resetCycle(matchId: string): Promise<MatchState> {
    const match = await this.store.startNewCycle(matchId, { onlyIfCompleted: true });
    const state = await this.store.getMatchState(matchId);
    if (!state) throw new AppError(404, "Match not found");
    this.hub.publish(matchId, { type: "match_reset", matchId, cycle: match.cycle, state });
    return state;
  }
}

import { openPredictionFor, requiredRunRate, type Ball, type MatchState, type Prediction } from "@krikbuzz/shared";

/** "just now" / "12s ago" / "4m ago" for chat timestamps. */
export function timeAgo(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function clockTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function formatDecimal(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : "0.00";
}

export interface OpenOverInfo {
  cycle: number;
  innings: number;
  over: number;
  reason: string;
}

/** Explains the open over. The rule itself lives in `openPredictionFor`. */
export function openOverFor(state: MatchState): OpenOverInfo {
  const open = state.openPrediction;
  if (open.cycle !== state.cycle) {
    return { ...open, reason: "First over of the next match. Locks on its first ball." };
  }
  const label = open.innings === state.currentInnings ? `over ${open.over}` : `over ${open.over} of the chase`;
  const waiting = open.innings === state.currentInnings && open.over === state.currentOver;
  return {
    ...open,
    reason: waiting
      ? `Over ${open.over} hasn't started. Locks on its first ball.`
      : `Open while over ${state.currentOver} is bowled. Locks on the first ball of ${label}.`,
  };
}

/** The match state after a ball, so the scoreboard and lock move with the feed. */
export function stateAfterBall(state: MatchState, ball: Ball, batting?: MatchState["batting"]): MatchState {
  const overComplete = ball.legal && ball.ballInOver === 6;
  const currentOver = overComplete ? Math.min(ball.over + 1, state.formatOvers) : ball.over;
  return {
    ...state,
    lastSeq: ball.seq,
    score: ball.score,
    batting: batting ?? state.batting,
    currentInnings: ball.innings,
    currentOver,
    openPrediction: openPredictionFor({
      completed: false,
      cycle: ball.cycle,
      innings: ball.innings,
      over: overComplete ? ball.over + 1 : ball.over,
      overStarted: !overComplete,
      formatOvers: state.formatOvers,
    }),
    innings:
      state.innings && state.innings.innings === ball.innings
        ? {
            ...state.innings,
            runs: ball.score.runs,
            wickets: ball.score.wickets,
            legalBalls: ball.score.legalBalls,
            overs: ball.score.overs,
            runRate: ball.score.runRate,
          }
        : state.innings,
  };
}

export function predictionOutcomeLabel(prediction: Prediction): string {
  if (!prediction.scored) return "Pending";
  if (prediction.points === 10) return "+10 exact";
  if (prediction.points === 3) return "+3 adjacent";
  return "0 missed";
}

export function predictionOutcomeClass(prediction: Prediction): string {
  if (!prediction.scored) return "pending";
  if (prediction.points === 10) return "exact";
  if (prediction.points === 3) return "adjacent";
  return "missed";
}

/** Short label for an over: "Ov 3", plus "b3" when the over is underway. */
export function overBallLabel(ball: Pick<Ball, "over" | "ballInOver" | "extraType">): string {
  if (ball.extraType !== null) return `Ov ${ball.over}`;
  return `Ov ${ball.over}.${ball.ballInOver}`;
}

/** Human text for the chase equation, or null when not chasing. */
export function chaseText(state: MatchState): string | null {
  const innings = state.innings;
  if (!innings || innings.innings !== 2 || innings.target === null || state.status === "completed") return null;
  const need = Math.max(0, innings.target - innings.runs);
  const ballsLeft = Math.max(0, state.formatOvers * 6 - innings.legalBalls);
  if (ballsLeft === 0) return null;
  const rrr = requiredRunRate(innings.target, innings.runs, innings.legalBalls, state.formatOvers * 6);
  return `Need ${need} from ${ballsLeft} ball${ballsLeft === 1 ? "" : "s"} · RRR ${rrr.toFixed(2)}`;
}

/** Feedback for the latest ball, used for aria-live announcements. */
export function ballAnnouncement(ball: Ball): string {
  const score = `${ball.score.runs}/${ball.score.wickets}`;
  if (ball.wicket) {
    return `Wicket! ${ball.dismissed ?? ball.batter} out ${ball.wicketType ?? ""} to ${ball.bowler}. ${score} after ${ball.score.overs} overs.`;
  }
  if (ball.extraType === "wide") return `Wide from ${ball.bowler}. ${score}.`;
  if (ball.extraType === "noball") return `No ball from ${ball.bowler}, ${ball.runs} off the bat. ${score}.`;
  if (ball.totalRuns === 4) return `Four! ${ball.batter} finds the gap. ${score}.`;
  if (ball.totalRuns === 6) return `Six! ${ball.batter} clears the ropes. ${score}.`;
  if (ball.totalRuns === 0) return `Dot ball from ${ball.bowler} to ${ball.batter}. ${score}.`;
  return `${ball.totalRuns} run${ball.totalRuns === 1 ? "" : "s"} for ${ball.batter}. ${score}.`;
}

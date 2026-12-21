import type { Ball, InningsState, MatchState, Prediction } from "@krikbuzz/shared";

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
  open: boolean;
  over: number | null;
  /** True when the current over has not started yet (ball 0). */
  startsNext: boolean;
  reason: string;
}

/**
 * Mirrors the server's prediction window:
 *  - legalBalls % 6 === 0 → the current over is open (not started yet)
 *  - otherwise → the next over is open until the current one ends
 *  - once the innings/match is complete → closed
 */
export function openOverFor(state: MatchState, innings: InningsState | null): OpenOverInfo {
  if (state.status === "completed" || !innings || innings.status !== "live") {
    return { open: false, over: null, startsNext: false, reason: "Predictions are closed for this innings." };
  }
  const ballsThisOver = innings.legalBalls % 6;
  if (ballsThisOver === 0) {
    if (state.currentOver > state.formatOvers) {
      return { open: false, over: null, startsNext: false, reason: "Predictions are closed for this innings." };
    }
    return {
      open: true,
      over: state.currentOver,
      startsNext: false,
      reason: `Over ${state.currentOver} hasn't started — locks on the first ball.`,
    };
  }
  const next = state.currentOver + 1;
  if (next > state.formatOvers) {
    return { open: false, over: null, startsNext: true, reason: "No overs left to predict in this innings." };
  }
  return {
    open: true,
    over: next,
    startsNext: true,
    reason: `Open until over ${state.currentOver} ends, locks at the first ball of over ${next}.`,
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
  const rrr = Math.round(((need * 6) / ballsLeft + Number.EPSILON) * 100) / 100;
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

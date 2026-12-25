import { BUCKETS, type Bucket, type OpenPrediction } from "./types.js";

/** Round to two decimals without floating-point noise. */
export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Cricket overs use legal balls only: 13 balls -> "2.1". */
export function formatOvers(legalBalls: number): string {
  const balls = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(balls / 6)}.${balls % 6}`;
}

export function oversToBalls(overs: string | number): number {
  const value = typeof overs === "number" ? overs : Number.parseFloat(overs);
  if (!Number.isFinite(value) || value < 0) return 0;
  const whole = Math.floor(value);
  const part = Math.round((value - whole) * 10);
  return whole * 6 + Math.min(part, 5);
}

/** Runs per over. Zero before the first legal ball (never NaN/Infinity). */
export function runRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  // Rounded from whole numbers; 9.075 has no exact binary form and would drop to 9.07.
  return Math.round((runs * 600) / legalBalls) / 100;
}

/** Runs per over the chasing side still needs. */
export function requiredRunRate(
  target: number,
  runs: number,
  legalBalls: number,
  totalBalls: number,
): number {
  const ballsLeft = totalBalls - legalBalls;
  if (ballsLeft <= 0) return 0;
  return Math.round(((target - runs) * 600) / ballsLeft) / 100;
}

export function bucketForRuns(runs: number): Bucket {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function bucketIndex(bucket: Bucket): number {
  return BUCKETS.indexOf(bucket);
}

export function isBucket(value: unknown): value is Bucket {
  return typeof value === "string" && (BUCKETS as readonly string[]).includes(value);
}

/**
 * Prediction scoring: 10 points for the exact bucket, 3 for an adjacent
 * bucket, 0 otherwise.
 */
export function pointsForPrediction(predicted: Bucket, actualRuns: number): number {
  const predictedIndex = bucketIndex(predicted);
  const actualIndex = bucketIndex(bucketForRuns(actualRuns));
  if (predictedIndex === -1 || actualIndex === -1) return 0;
  const distance = Math.abs(predictedIndex - actualIndex);
  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}

/** Display label for a delivery, e.g. "4", "W", "wd", "nb+1". */
export function ballLabel(ball: {
  totalRuns: number;
  wicket: boolean;
  extraType: "wide" | "noball" | null;
  runs: number;
}): string {
  if (ball.wicket) return "W";
  if (ball.extraType === "wide") return ball.totalRuns > 1 ? `${ball.totalRuns}wd` : "wd";
  if (ball.extraType === "noball") return ball.runs > 0 ? `nb+${ball.runs}` : "nb";
  return String(ball.totalRuns);
}

/** True when a delivery is a legal ball (wides and no-balls are not). */
export function isLegalDelivery(extraType: "wide" | "noball" | null): boolean {
  return extraType === null;
}

/** Overs left, e.g. 42 balls remaining in a T20 -> "7.0". */
export function oversRemaining(totalBalls: number, legalBalls: number): string {
  return formatOvers(Math.max(0, totalBalls - legalBalls));
}

/**
 * The one over that is open for predictions. An over locks on its first
 * delivery, legal or not, so a wide or no-ball first up also closes it.
 * During the last over of the first innings the chase's opening over opens, and
 * in the last over of the chase (or once it is decided) the next match's does.
 */
export function openPredictionFor(input: {
  completed: boolean;
  cycle: number;
  innings: number;
  over: number;
  /** True once any delivery of `over` has been bowled. */
  overStarted: boolean;
  formatOvers: number;
}): OpenPrediction {
  const { completed, cycle, innings, over, overStarted, formatOvers } = input;
  if (completed) return { cycle: cycle + 1, innings: 1, over: 1 };
  const candidate = overStarted ? over + 1 : over;
  if (candidate <= formatOvers) return { cycle, innings, over: candidate };
  return innings === 1 ? { cycle, innings: 2, over: 1 } : { cycle: cycle + 1, innings: 1, over: 1 };
}

import type { Ball, ExtraType } from "@krikbuzz/shared";
import type { InningsRow, MatchRow, Store } from "../db/store.js";
import type { DeliveryInput, Engine } from "./engine.js";
import { parseSimState, type SimState } from "./sim-state.js";
import { squadFor } from "./teams.js";

const RESET_DELAY_MS = 8000;

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Small deterministic PRNG so the same cycle/seq produces the same delivery. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface StepResult {
  generated: number;
  balls: Ball[];
}

/**
 * Drives the always-live `demo` match. One ball every `intervalMs` (2s by
 * default, well inside the 3s requirement), two innings per cycle, and a new
 * cycle after a short break — sequence numbers keep increasing forever.
 */
export class Simulator {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private resetAt: number | null = null;
  private readonly matchId: string;
  /** In-process mutex: timer ticks and admin `step()` never interleave. */
  private chain: Promise<void> = Promise.resolve();
  private inFlight: Promise<void> | null = null;

  constructor(
    private readonly store: Store,
    private readonly engine: Engine,
    private readonly intervalMs: number,
    matchId = "demo",
  ) {
    this.matchId = matchId;
  }

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule(200);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await (this.inFlight ?? Promise.resolve());
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private schedule(delayMs: number): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.running) return;
      const run: Promise<void> = this.exclusive(() => this.tick()).finally(() => {
        this.inFlight = null;
        this.schedule(this.intervalMs);
      });
      this.inFlight = run;
    }, delayMs);
    this.timer.unref?.();
  }

  private async tick(): Promise<void> {
    try {
      const match = await this.store.getMatch(this.matchId);
      if (!match) return;

      if (match.status === "completed") {
        if (this.resetAt === null) {
          this.resetAt = Date.now() + RESET_DELAY_MS;
          return;
        }
        if (Date.now() >= this.resetAt) {
          await this.engine.resetCycle(this.matchId);
          this.resetAt = null;
        }
        return;
      }

      this.resetAt = null;
      await this.stepOnce();
    } catch (error) {
      console.error("[simulator] tick failed", error);
    }
  }

  /**
   * Generate balls immediately. Used by POST /api/matches/:id/simulate.
   * If the match has finished, a new cycle starts first.
   */
  step(count = 1): Promise<StepResult> {
    return this.exclusive(async () => {
      const balls: Ball[] = [];
      const target = Math.max(1, Math.min(count, 600));
      for (let i = 0; i < target; i += 1) {
        let match = await this.store.getMatch(this.matchId);
        if (!match) break;
        if (match.status === "completed") {
          await this.engine.resetCycle(this.matchId);
          this.resetAt = null;
          match = await this.store.getMatch(this.matchId);
          if (!match) break;
        }
        const ball = await this.stepOnce();
        if (!ball) break;
        balls.push(ball);
      }
      return { generated: balls.length, balls };
    });
  }

  private async initSimState(match: MatchRow, innings: InningsRow): Promise<SimState> {
    const batting = squadFor(innings.batting_team);
    const bowling = squadFor(innings.bowling_team);
    const state: SimState = {
      cycle: match.cycle,
      innings: innings.innings,
      battingTeam: innings.batting_team,
      bowlingTeam: innings.bowling_team,
      battingOrder: batting.battingOrder,
      bowlingAttack: bowling.bowlingAttack,
      striker: batting.battingOrder[0]!,
      nonStriker: batting.battingOrder[1]!,
      bowler: bowling.bowlingAttack[0]!,
      nextBatterIndex: 2,
      bowlerIndex: 0,
    };
    await this.store.setSimState(this.matchId, state);
    return state;
  }

  private nextDelivery(sim: SimState, match: MatchRow, seq: number): DeliveryInput {
    const seed =
      (hashString(this.matchId) ^ Math.imul(match.cycle, 0x9e3779b1) ^ Math.imul(seq, 0x85ebca6b)) >>> 0;
    const rng = mulberry32(seed);
    const roll = rng();

    let runsOffBat = 0;
    let extraType: ExtraType = null;
    let wicket = false;
    let wicketType: string | null = null;

    // T20-ish outcome distribution: aggressive but believable.
    if (roll < 0.29) runsOffBat = 0;
    else if (roll < 0.58) runsOffBat = 1;
    else if (roll < 0.7) runsOffBat = 2;
    else if (roll < 0.73) runsOffBat = 3;
    else if (roll < 0.85) runsOffBat = 4;
    else if (roll < 0.915) runsOffBat = 6;
    else if (roll < 0.94) extraType = "wide";
    else if (roll < 0.955) extraType = "noball";
    else {
      wicket = true;
      const typeRoll = rng();
      wicketType =
        typeRoll < 0.25
          ? "bowled"
          : typeRoll < 0.7
            ? "caught"
            : typeRoll < 0.85
              ? "lbw"
              : typeRoll < 0.9
                ? "stumped"
                : "run out";
    }

    if (extraType === "wide") runsOffBat = 0;
    if (extraType === "noball") runsOffBat = rng() < 0.5 ? 1 : 0;

    return {
      batter: sim.striker,
      bowler: sim.bowler,
      runsOffBat,
      extraType,
      wicket,
      wicketType,
      dismissed: wicket ? sim.striker : null,
    };
  }

  private async stepOnce(): Promise<Ball | null> {
    const match = await this.store.getMatch(this.matchId);
    if (!match || match.status === "completed") return null;
    const innings = await this.store.getInnings(this.matchId, match.cycle, match.current_innings);
    if (!innings || innings.status !== "live") return null;

    let sim = parseSimState(match.sim_state);
    if (!sim || sim.cycle !== match.cycle || sim.innings !== match.current_innings) {
      sim = await this.initSimState(match, innings);
    }

    const seq = (await this.store.maxSeq(this.matchId)) + 1;
    const delivery = this.nextDelivery(sim, match, seq);
    const outcome = await this.engine.applyDelivery(this.matchId, delivery);

    if (outcome.matchCompleted || outcome.inningsCompleted) {
      // Next innings/cycle initialises a fresh batting card on the next ball.
      await this.store.setSimState(this.matchId, null);
      return outcome.ball;
    }

    const ball = outcome.ball;

    if (ball.wicket) {
      const nextBatter = sim.battingOrder[sim.nextBatterIndex];
      if (nextBatter) {
        sim.striker = nextBatter;
        sim.nextBatterIndex += 1;
      }
    } else if (ball.totalRuns % 2 === 1 && ball.extraType !== "wide") {
      // Odd runs (including no-ball runs) change ends. Wides do not.
      [sim.striker, sim.nonStriker] = [sim.nonStriker, sim.striker];
    }

    if (outcome.overCompleted) {
      // End of over: change ends and hand the ball to the next bowler.
      [sim.striker, sim.nonStriker] = [sim.nonStriker, sim.striker];
      sim.bowlerIndex = (sim.bowlerIndex + 1) % sim.bowlingAttack.length;
      sim.bowler = sim.bowlingAttack[sim.bowlerIndex]!;
    }

    await this.store.setSimState(this.matchId, sim);
    return ball;
  }
}

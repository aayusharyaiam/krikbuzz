import { randomUUID } from "node:crypto";
import type { Ball, ExtraType } from "@krikbuzz/shared";
import type { InningsRow, MatchRow, Store } from "../db/store.js";
import type { DeliveryFacts, DeliveryInput, Engine } from "./engine.js";
import { parseSimState, type SimState } from "./sim-state.js";
import { squadFor } from "./teams.js";

/** Slack on top of the ball interval before another instance may take over. */
const LEASE_GRACE_MS = 2500;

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
 * match on the very next tick — sequence numbers keep increasing forever.
 */
export class Simulator {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly instanceId = randomUUID();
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

  private get leaseName(): string {
    return `simulator:${this.matchId}`;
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
    const wasRunning = this.running;
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await (this.inFlight ?? Promise.resolve());
    if (wasRunning) {
      // Hand over straight away instead of making others wait for expiry.
      await this.store.releaseLease(this.leaseName, this.instanceId).catch(() => undefined);
    }
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /**
   * Fixed-rate schedule: time spent on the database comes out of the wait, so
   * a slow round trip does not stretch the gap between balls.
   */
  private schedule(delayMs: number): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.running) return;
      const startedAt = Date.now();
      const run: Promise<void> = this.exclusive(() => this.tick()).finally(() => {
        this.inFlight = null;
        this.schedule(Math.max(50, this.intervalMs - (Date.now() - startedAt)));
      });
      this.inFlight = run;
    }, delayMs);
    this.timer.unref?.();
  }

  private async tick(): Promise<void> {
    try {
      // With several API instances only the lease holder bowls; if it dies the
      // lease expires and another instance takes over from the stored state.
      if (!(await this.store.acquireLease(this.leaseName, this.instanceId, this.intervalMs + LEASE_GRACE_MS))) {
        return;
      }
      await this.bowlNext();
    } catch (error) {
      console.error("[simulator] tick failed", error);
    }
  }

  /** Bowl one ball, starting the next demo match first if this one is over. */
  private async bowlNext(): Promise<Ball | null> {
    const match = await this.store.getMatch(this.matchId);
    if (!match) return null;
    if (match.status === "completed") await this.engine.resetCycle(this.matchId);
    return this.stepOnce();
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
        const ball = await this.bowlNext();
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

  /**
   * One delivery plus the batting/bowling state it leads to, in a single
   * transaction under the match row lock. A crash cannot leave the two out of
   * step, and an admin's /simulate on another instance cannot interleave.
   */
  private async stepOnce(): Promise<Ball | null> {
    const outcome = await this.store.transaction(async () => {
      const match = await this.store.getMatchForUpdate(this.matchId);
      if (!match || match.status === "completed") return null;
      const innings = await this.store.getInnings(this.matchId, match.cycle, match.current_innings);
      if (!innings || innings.status !== "live") return null;

      let sim = parseSimState(match.sim_state);
      if (!sim || sim.cycle !== match.cycle || sim.innings !== match.current_innings) {
        sim = await this.initSimState(match, innings);
      }

      const seq = (await this.store.maxSeq(this.matchId)) + 1;
      const before = sim;
      let next: SimState | null = null;
      const result = await this.engine.commitDelivery(
        this.matchId,
        this.nextDelivery(sim, match, seq),
        async (facts) => {
          // The next innings or match initialises a fresh batting card.
          next = facts.ended ? null : advance(before, facts);
          await this.store.setSimState(this.matchId, next);
        },
      );
      const batting = next as SimState | null;
      return {
        ...result,
        batting: {
          striker: batting?.striker ?? null,
          nonStriker: batting?.nonStriker ?? null,
          bowler: batting?.bowler ?? null,
        },
      };
    });
    if (!outcome) return null;
    await this.engine.announce(outcome);
    return outcome.ball;
  }
}

/** Who is on strike and who bowls after a delivery. */
function advance(sim: SimState, { runs, wicket, overCompleted }: DeliveryFacts): SimState {
  const next = { ...sim };
  const changeEnds = () => {
    [next.striker, next.nonStriker] = [next.nonStriker, next.striker];
  };
  if (wicket) {
    const nextBatter = next.battingOrder[next.nextBatterIndex];
    if (nextBatter) {
      next.striker = nextBatter;
      next.nextBatterIndex += 1;
    }
  } else if (runs % 2 === 1) {
    // Only runs the batters actually ran change ends; the penalty run for a
    // wide or no-ball does not.
    changeEnds();
  }
  if (overCompleted) {
    changeEnds();
    next.bowlerIndex = (next.bowlerIndex + 1) % next.bowlingAttack.length;
    next.bowler = next.bowlingAttack[next.bowlerIndex]!;
  }
  return next;
}

import type { Ball } from "@krikbuzz/shared";
import type { Store } from "../db/store.js";
import type { Hub } from "../realtime/hub.js";
import { cleanOneLine, numbersAreGrounded, type LlmClient } from "./llm.js";

const DISMISSAL_PHRASES: Record<string, string> = {
  bowled: "is bowled",
  caught: "is caught",
  "caught behind": "is caught behind",
  lbw: "is trapped lbw",
  stumped: "is stumped",
  "run out": "is run out",
};

const VARIANTS = {
  dot: [
    "Dot ball — {bowler} keeps {batter} quiet.",
    "No run. {batter} defends solidly back to the bowler.",
    "Tight from {bowler}; {batter} cannot beat the field.",
  ],
  single: [
    "Single for {batter}, tucked into the leg side.",
    "One run as {batter} works it into the gap.",
    "{batter} rotates the strike with a quick single.",
  ],
  two: [
    "Two runs for {batter}, placed into the gap.",
    "Good running — {batter} comes back for two.",
  ],
  three: ["Three runs! Sharp running from {batter}.", "Three for {batter} with a long chase."],
  four: [
    "FOUR! {batter} finds the gap off {bowler}.",
    "Cracked away! {batter} beats the field for four.",
    "Beautiful timing from {batter} — four runs.",
  ],
  six: [
    "SIX! {batter} launches {bowler} over long-on.",
    "Maximum! {batter} clears the ropes with ease.",
    "That's huge — {batter} goes all the way for six.",
  ],
  wicket: [
    "WICKET! {batter} {dismissal} off {bowler}.",
    "Gone! {bowler} gets {batter} {dismissal}.",
    "Breakthrough! {batter} {dismissal}, and {bowler} celebrates.",
  ],
  wide: ["Wide down the leg side from {bowler}.", "Too wide outside off — extra run."],
  noball: ["No ball! {bowler} oversteps.", "Front-foot no ball from {bowler}."],
} as const;

function hash(value: number): number {
  let x = value ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

function pick(options: readonly string[], seed: number): string {
  return options[hash(seed) % options.length]!;
}

/**
 * Deterministic, fully grounded commentary used when no LLM key is configured
 * (and as the fallback whenever a model call fails or breaks the numeric guard).
 * It reads only fields that exist on the stored ball.
 */
export function templateCommentary(ball: Ball): string {
  let text: string;
  if (ball.wicket) {
    const phrase = DISMISSAL_PHRASES[ball.wicketType ?? "caught"] ?? "is out";
    text = pick(VARIANTS.wicket, ball.seq)
      .replace("{batter}", ball.dismissed ?? ball.batter)
      .replace("{dismissal}", phrase)
      .replace("{bowler}", ball.bowler);
    text += ` ${ball.score.runs}/${ball.score.wickets} after ${ball.score.overs}.`;
  } else if (ball.extraType === "wide") {
    text = pick(VARIANTS.wide, ball.seq).replace("{bowler}", ball.bowler);
  } else if (ball.extraType === "noball") {
    text = pick(VARIANTS.noball, ball.seq).replace("{bowler}", ball.bowler);
    if (ball.runs > 0) text += ` ${ball.runs} off the bat.`;
  } else {
    const key =
      ball.totalRuns === 0
        ? "dot"
        : ball.totalRuns === 1
          ? "single"
          : ball.totalRuns === 2
            ? "two"
            : ball.totalRuns === 3
              ? "three"
              : ball.totalRuns === 4
                ? "four"
                : ball.totalRuns === 6
                  ? "six"
                  : "single";
    text = pick(VARIANTS[key], ball.seq)
      .replace("{batter}", ball.batter)
      .replace("{bowler}", ball.bowler);
    if (ball.totalRuns >= 4) text += ` ${ball.score.runs}/${ball.score.wickets}.`;
  }
  return text.length > 220 ? `${text.slice(0, 217)}…` : text;
}

const COMMENTARY_SYSTEM = `You are a live cricket commentator.
Write ONE short sentence (maximum 22 words) about the delivery in the JSON.
Use ONLY facts present in the JSON: batter, bowler, runs, extras, wicket, score.
Never invent statistics, player names, teams, predictions or context.
No emojis, no quotation marks, no line breaks.`;

function validModelCommentary(text: string | null, ball: Ball): text is string {
  if (!text) return false;
  if (text.length < 8 || text.length > 240) return false;
  if (text.includes("\n")) return false;
  // Reject outputs that were cut off by the token limit mid-sentence.
  if (!/[.!?…]["')\]]?$/.test(text)) return false;
  return numbersAreGrounded(text, ball);
}

/**
 * Generates commentary off the critical path. The ball is persisted and
 * broadcast first; commentary is stored and emitted afterwards. A slow or
 * failing model can only delay the commentary line, never the live feed.
 */
export class CommentaryService {
  private queue: Ball[] = [];
  private active = 0;
  private stopped = false;

  constructor(
    private readonly store: Store,
    private readonly hub: Hub,
    private readonly llm: LlmClient,
    private readonly concurrency = 2,
  ) {}

  /** Stop accepting work (called on shutdown so timers do not touch a closed DB). */
  stop(): void {
    this.stopped = true;
    this.queue = [];
  }

  enqueue(ball: Ball): void {
    if (this.stopped) return;
    // No model configured: still asynchronous, so HTTP/WS never waits on text.
    if (!this.llm.enabled) {
      setImmediate(() => void this.finalize(ball, templateCommentary(ball), "fallback"));
      return;
    }
    if (this.queue.length >= 40) {
      // Model is behind: keep the feed moving with a template line.
      setImmediate(() => void this.finalize(ball, templateCommentary(ball), "fallback"));
      return;
    }
    this.queue.push(ball);
    this.drain();
  }

  private drain(): void {
    while (this.active < this.concurrency && this.queue.length > 0) {
      const ball = this.queue.shift()!;
      this.active += 1;
      void this.generate(ball).finally(() => {
        this.active -= 1;
        this.drain();
      });
    }
  }

  private async generate(ball: Ball): Promise<void> {
    let text: string | null = null;
    if (this.llm.enabled) {
      const payload = {
        batter: ball.batter,
        bowler: ball.bowler,
        runsOffBat: ball.runs,
        extras: ball.extras,
        extraType: ball.extraType,
        totalRuns: ball.totalRuns,
        wicket: ball.wicket,
        wicketType: ball.wicketType,
        dismissed: ball.dismissed,
        over: ball.over,
        ballInOver: ball.ballInOver,
        score: ball.score,
      };
      text = cleanOneLine(
        await this.llm.complete(COMMENTARY_SYSTEM, JSON.stringify(payload), {
          maxTokens: 80,
          temperature: 0.6,
          background: true,
        }),
      );
    }
    if (!validModelCommentary(text, ball)) {
      await this.finalize(ball, templateCommentary(ball), "fallback");
      return;
    }
    await this.finalize(ball, text, "ready");
  }

  private async finalize(ball: Ball, text: string, status: "ready" | "fallback"): Promise<void> {
    if (this.stopped) return;
    try {
      await this.store.setBallCommentary(ball.matchId, ball.seq, text, status);
      if (this.stopped) return;
      this.hub.publish(ball.matchId, {
        type: "commentary",
        matchId: ball.matchId,
        seq: ball.seq,
        text,
      });
    } catch (error) {
      if (!this.stopped) console.error("[commentary] failed to store commentary", error);
    }
  }
}

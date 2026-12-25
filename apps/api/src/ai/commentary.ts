import type { Ball, CommentarySource } from "@krikbuzz/shared";
import type { Store } from "../db/store.js";
import type { Hub } from "../realtime/hub.js";
import { commentaryFacts, commentaryIsGrounded } from "./grounding.js";
import { cleanOneLine, type LlmClient } from "./llm.js";

const DISMISSALS: Record<string, string> = {
  bowled: "is bowled by {bowler}",
  caught: "is caught off {bowler}",
  "caught behind": "is caught behind off {bowler}",
  lbw: "is lbw to {bowler}",
  stumped: "is stumped off {bowler}",
  "run out": "is run out",
};

/** Only facts on the ball row: no shot directions or field positions, which we do not record. */
const VARIANTS = {
  dot: [
    "Dot ball — {bowler} keeps {batter} quiet.",
    "No run. {batter} cannot score off {bowler}.",
    "Tight from {bowler}; nothing for {batter}.",
  ],
  single: [
    "Single for {batter} off {bowler}.",
    "One run to {batter}, who rotates the strike.",
    "{batter} takes a single off {bowler}.",
  ],
  two: ["Two runs for {batter} off {bowler}.", "{batter} comes back for two."],
  three: ["Three runs for {batter}!", "They run three; {batter} adds to the total."],
  four: [
    "FOUR! {batter} finds the boundary off {bowler}.",
    "Four more for {batter}, and {bowler} pays the price.",
    "{batter} beats the field for four.",
  ],
  six: [
    "SIX! {batter} launches {bowler} over the rope.",
    "Maximum! {batter} goes all the way.",
    "That's six — {batter} takes on {bowler} and wins.",
  ],
  wicket: ["WICKET! {batter} {dismissal}.", "Gone! {batter} {dismissal}.", "Breakthrough! {batter} {dismissal}."],
  wide: ["Wide from {bowler}.", "{bowler} strays — that's a wide."],
  noball: ["No ball from {bowler}.", "{bowler} is called for a no ball."],
} as const;

function hash(value: number): number {
  let x = value ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

function kindOf(ball: Ball): keyof typeof VARIANTS {
  if (ball.wicket) return "wicket";
  if (ball.extraType) return ball.extraType;
  return (["dot", "single", "two", "three", "four", "four", "six"] as const)[ball.runs] ?? "single";
}

/** Deterministic commentary, used at once for every ball and whenever a model line is missing or wrong. */
export function templateCommentary(ball: Ball): string {
  const kind = kindOf(ball);
  const options = VARIANTS[kind];
  let text = options[hash(ball.seq) % options.length]!
    .replace("{dismissal}", DISMISSALS[ball.wicketType ?? "caught"] ?? "is out")
    .replace("{batter}", ball.wicket ? (ball.dismissed ?? ball.batter) : ball.batter)
    .replace("{bowler}", ball.bowler);
  if (kind === "noball" && ball.runs > 0) text += ` ${ball.runs} off the bat.`;
  if (kind === "wicket") text += ` ${ball.score.runs}/${ball.score.wickets} after ${ball.score.overs}.`;
  if (kind === "four" || kind === "six") text += ` ${ball.score.runs}/${ball.score.wickets}.`;
  return text;
}

const COMMENTARY_SYSTEM = `You are a live cricket commentator.
You get a JSON array of deliveries. For each one write ONE lively sentence, at most 20 words.
Reply with one line per delivery, formatted exactly as: <id>|<sentence>
Rules:
- Use ONLY facts in that delivery's JSON. Name the batter or bowler.
- Never mention where the ball went, the type of shot or delivery, fielders, the crowd or the weather: that is not in the data.
- Never invent statistics, milestones or predictions.
- Say "wide" or "no ball" only when extraType says so, and say a batter is out only when wicket is true.
- No emojis, no markdown.`;

/** Newest balls sent in one call; older ones keep their template line. */
const MAX_BATCH = 8;

/**
 * Commentary runs after a ball is already stored and broadcast, so nothing
 * here can hold up the live feed. Each ball gets a template line at once, and
 * a model line replaces it when one arrives and passes the grounding checks.
 *
 * Balls bowled while a call is running (or while waiting out the interval) are
 * sent together in the next one. That covers every ball with a handful of
 * calls a minute, which free LLM tiers allow.
 */
export class CommentaryService {
  private pending: Ball[] = [];
  private timer: NodeJS.Timeout | null = null;
  private calling = false;
  private lastCallAt = 0;
  private stopped = false;

  constructor(
    private readonly store: Store,
    private readonly hub: Hub,
    private readonly llm: LlmClient,
    private readonly intervalMs = 0,
  ) {}

  /** Stop accepting work, so timers do not touch a closed database. */
  stop(): void {
    this.stopped = true;
    this.pending = [];
    if (this.timer) clearTimeout(this.timer);
  }

  enqueue(ball: Ball): void {
    if (this.stopped) return;
    setImmediate(() => {
      void this.save(ball, templateCommentary(ball), "template").then(() => {
        // Do not spend quota on a match nobody has open.
        if (this.stopped || !this.llm.enabled || !this.hub.hasAudience(ball.matchId)) return;
        this.pending.push(ball);
        if (this.pending.length > MAX_BATCH) this.pending.shift();
        this.schedule();
      });
    });
  }

  private schedule(): void {
    if (this.stopped || this.timer || this.calling || this.pending.length === 0) return;
    const wait = Math.max(0, this.lastCallAt + this.intervalMs - Date.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      const batch = this.pending;
      this.pending = [];
      this.calling = true;
      this.lastCallAt = Date.now();
      void this.generate(batch)
        .catch((error) => console.error("[commentary] generation failed", error))
        .finally(() => {
          this.calling = false;
          this.schedule();
        });
    }, wait);
    this.timer.unref?.();
  }

  private async generate(batch: Ball[]): Promise<void> {
    const payload = batch.map((ball, index) => ({ id: index + 1, ...commentaryFacts(ball) }));
    const reply = await this.llm.complete(COMMENTARY_SYSTEM, JSON.stringify(payload), {
      maxTokens: 60 * batch.length + 40,
      temperature: 0.7,
      background: true,
    });
    if (!reply) return;
    for (const line of reply.split("\n")) {
      const match = /^\W*(\d+)\s*\|\s*(.+)$/.exec(line);
      const ball = match ? batch[Number(match[1]) - 1] : undefined;
      const text = cleanOneLine(match?.[2] ?? null);
      if (ball && text && commentaryIsGrounded(text, ball)) await this.save(ball, text, "ai");
    }
  }

  private async save(ball: Ball, text: string, source: CommentarySource): Promise<void> {
    if (this.stopped) return;
    try {
      await this.store.setBallCommentary(ball.matchId, ball.seq, text, source === "ai" ? "ready" : "fallback");
      if (this.stopped) return;
      this.hub.publish(ball.matchId, { type: "commentary", matchId: ball.matchId, seq: ball.seq, text, source });
    } catch (error) {
      if (!this.stopped) console.error("[commentary] failed to store commentary", error);
    }
  }
}

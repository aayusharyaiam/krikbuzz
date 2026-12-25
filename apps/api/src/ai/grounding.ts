import type { Ball } from "@krikbuzz/shared";
import { SQUADS } from "../game/teams.js";

/**
 * Checks on model output. The model may only restate facts we computed, so
 * anything we cannot match against those facts is rejected and the caller
 * uses its own deterministic text instead.
 */

const KNOWN_NAMES = Object.values(SQUADS).flatMap((squad) => [squad.name, ...squad.battingOrder]);
const KNOWN_NAME_WORDS = new Set(KNOWN_NAMES.flatMap((name) => name.toLowerCase().split(" ")));

/** Quantities spelled as words, which a digit check would miss. */
const NUMBER_WORDS =
  /\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|century|centuries|dozen|double|triple|hat-?trick|maiden)\b/gi;

const NEGATION = /\b(not|no|never|none|without|neither|nobody)\b|n't\b/i;

/** Every numeric token in a string. */
export function extractNumbers(text: string): string[] {
  return text.match(/\d+(?:\.\d+)?/g) ?? [];
}

/** True when every number in the text exists somewhere in the facts. */
export function numbersAreGrounded(text: string, facts: unknown): boolean {
  const allowed = new Set(extractNumbers(JSON.stringify(facts)));
  return extractNumbers(text).every((number) => allowed.has(number));
}

/**
 * Capitalised words that are not in `source`. A lone unknown word opening a
 * sentence is let through, since it is nearly always just a word ("Lovely").
 */
function hasForeignNames(text: string, source: string): boolean {
  const known = new Set(source.toLowerCase().match(/[\p{L}]+/gu) ?? []);
  for (const match of text.matchAll(/\p{Lu}\p{Ll}+/gu)) {
    const word = match[0].toLowerCase();
    if (known.has(word)) continue;
    const opensSentence = /(^|[.!?…—-]\s*["'(]?)$/.test(text.slice(0, match.index));
    if (!opensSentence || KNOWN_NAME_WORDS.has(word)) return true;
  }
  return false;
}

/**
 * True when `candidate` says the same thing as `verified`: the same numbers in
 * the same order (so 45 off 30 cannot become 30 off 45, nor move to another
 * player), no new names or spelled-out quantities, and no flipped negation.
 */
export function isFaithfulRephrase(candidate: string, verified: string): boolean {
  if (extractNumbers(candidate).join() !== extractNumbers(verified).join()) return false;
  const lowerVerified = verified.toLowerCase();
  for (const word of candidate.match(NUMBER_WORDS) ?? []) {
    if (!lowerVerified.includes(word.toLowerCase())) return false;
  }
  if (NEGATION.test(candidate) !== NEGATION.test(verified)) return false;
  if (hasForeignNames(candidate, verified)) return false;

  // Players and teams keep their order too, so batter and bowler cannot swap.
  const lowerCandidate = candidate.toLowerCase();
  const positions = KNOWN_NAMES.filter((name) => lowerVerified.includes(name.toLowerCase()))
    .map((name) => ({
      verified: lowerVerified.indexOf(name.toLowerCase()),
      candidate: lowerCandidate.indexOf(name.toLowerCase().split(" ").at(-1)!),
    }))
    .filter((entry) => entry.candidate !== -1)
    .sort((a, b) => a.verified - b.verified);
  return positions.every((entry, index) => index === 0 || positions[index - 1]!.candidate <= entry.candidate);
}

/** Field placements and shots are not in our data, so naming one is a guess. */
const INVENTED_DETAIL =
  /\b(leg[- ]side|off[- ]side|on[- ]side|long[- ]?(on|off)|mid[- ]?(wicket|on|off)|(extra |deep )?cover|(square|fine|third)[- ](leg|man)|point|slips?|gully|yorker|bouncer|googly|full toss|metres?|meters?|km|kph|mph|crowd)\b/i;

/** The only fields a commentary line may draw on. */
export function commentaryFacts(ball: Ball) {
  return {
    batter: ball.batter,
    bowler: ball.bowler,
    runsOffBat: ball.runs,
    extraType: ball.extraType,
    totalRuns: ball.totalRuns,
    wicket: ball.wicket,
    wicketType: ball.wicketType,
    dismissed: ball.dismissed,
    score: `${ball.score.runs}/${ball.score.wickets}`,
    overs: ball.score.overs,
  };
}

/** True when a model's line matches what actually happened on this ball. */
export function commentaryIsGrounded(text: string, ball: Ball): boolean {
  if (text.length < 8 || text.length > 240 || text.includes("\n")) return false;
  // Cut off by the token limit.
  if (!/[.!?…]["')\]]?$/.test(text)) return false;
  const facts = commentaryFacts(ball);
  if (!numbersAreGrounded(text, facts)) return false;
  if (hasForeignNames(text, JSON.stringify(facts)) || INVENTED_DETAIL.test(text)) return false;

  for (const [, amount] of text.matchAll(/\b(\d+) runs?\b/gi)) {
    if (![ball.runs, ball.totalRuns, ball.score.runs].includes(Number(amount))) return false;
  }
  const words = ["zero", "one", "two", "three", "four", "five", "six"];
  const spelled = [words[ball.runs], words[ball.totalRuns]];
  for (const word of text.match(NUMBER_WORDS) ?? []) {
    if (!spelled.includes(word.toLowerCase())) return false;
  }
  if (/\bmaximum\b/i.test(text) && ball.runs !== 6) return false;
  if (/\bboundary\b/i.test(text) && ball.runs !== 4 && ball.runs !== 6) return false;
  if (/\bdot\b/i.test(text) && ball.totalRuns !== 0) return false;
  if (/\bwides?\b/i.test(text) !== (ball.extraType === "wide")) return false;
  if (/\bno[- ]ball\b/i.test(text) !== (ball.extraType === "noball")) return false;
  const saysOut = /\b(wicket|dismiss\w*|gone|lbw|stumped|caught|run out|clean bowled|out)\b/i.test(text);
  return ball.wicket ? saysOut || /\bbowled\b/i.test(text) : !saysOut;
}

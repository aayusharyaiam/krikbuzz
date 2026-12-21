import {
  formatOvers,
  requiredRunRate,
  round2,
  type AskResponse,
  type InningsSummary,
} from "@krikbuzz/shared";
import type { MatchRow, Store } from "../db/store.js";
import { AppError } from "../errors.js";
import { cleanOneLine, numbersAreGrounded, type LlmClient } from "./llm.js";

export type AskIntent =
  | "score"
  | "top_scorer"
  | "wickets"
  | "run_rate"
  | "required_rate"
  | "last_over"
  | "last_wicket"
  | "boundaries"
  | "best_bowler"
  | "player_batting"
  | "player_bowling"
  | "leaderboard"
  | "result"
  | "target"
  | "striker"
  | "overs"
  | "summary"
  | "unknown";

const KNOWN_INTENTS: AskIntent[] = [
  "score",
  "top_scorer",
  "wickets",
  "run_rate",
  "required_rate",
  "last_over",
  "last_wicket",
  "boundaries",
  "best_bowler",
  "player_batting",
  "player_bowling",
  "leaderboard",
  "result",
  "target",
  "striker",
  "overs",
  "summary",
  "unknown",
];

const REFUSAL =
  "I can only answer from this match's stored data, and I don't have that detail. " +
  "Try asking about the score, top scorer, wickets, run rate, target, last over, a player's stats, or the fan leaderboard.";

/** Other matches, tournaments and historical seasons are not in the store. */
const OUT_OF_SCOPE =
  /\b(?:19|20)\d{2}\b|\b(world cup|asia cup|ipl|bbl|psl|series|tournament|season)\b/;

export function isOutOfScope(question: string): boolean {
  return OUT_OF_SCOPE.test(question.toLowerCase());
}

interface PlayerFact {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  wickets: number;
  runsConceded: number;
  legalBalls: number;
}

interface AskFacts {
  match: {
    teams: [string, string];
    venue: string;
    status: "live" | "completed";
    formatOvers: number;
    result: string | null;
  };
  innings: {
    number: number;
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    legalBalls: number;
    runRate: number;
    target: number | null;
    ballsRemaining: number;
    requiredRate: number | null;
    status: "live" | "completed";
  } | null;
  firstInnings: { team: string; runs: number; wickets: number; overs: string } | null;
  currentOver: number;
  topScorer: PlayerFact | null;
  bestBowler: PlayerFact | null;
  lastOver: { over: number; runs: number } | null;
  lastWicket: {
    batter: string;
    bowler: string;
    type: string;
    runs: number;
    wickets: number;
    overs: string;
  } | null;
  boundaries: { fours: number; sixes: number };
  striker: { name: string; runs: number; balls: number } | null;
  leader: { name: string; points: number; predictions: number; exact: number } | null;
  latestSummary: InningsSummary | null;
  players: PlayerFact[];
}

/** "1 run" / "2 runs" — keeps generated answers grammatical without changing numbers. */
function count(n: number, singular: string, plural = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

function dismissalLabel(type: string | null): string {
  switch (type) {
    case "bowled":
      return "bowled";
    case "lbw":
      return "lbw";
    case "stumped":
      return "stumped";
    case "run out":
      return "run out";
    case "caught behind":
      return "caught behind";
    default:
      return "caught";
  }
}

async function buildFacts(store: Store, match: MatchRow): Promise<AskFacts> {
  const [
    innings,
    firstInnings,
    batting,
    bowling,
    inningsBowling,
    inningsBatting,
    overScores,
    lastWicketBall,
    state,
    leaders,
    summaries,
  ] = await Promise.all([
    store.getInnings(match.id, match.cycle, match.current_innings),
    store.getInnings(match.id, match.cycle, 1),
    store.getBattingCard(match.id, match.cycle),
    store.getBowlingCard(match.id, match.cycle),
    store.getBowlingCard(match.id, match.cycle, match.current_innings),
    store.getBattingCard(match.id, match.cycle, match.current_innings),
    store.getOverScores(match.id, match.cycle, match.current_innings),
    store.getLastWicket(match.id, match.cycle, match.current_innings),
    store.getMatchState(match.id),
    store.leaderboard(match.id, 1),
    store.listSummaries(match.id, match.cycle),
  ]);
  const matchBatting = batting;

  const players = new Map<string, PlayerFact>();
  for (const row of matchBatting) {
    players.set(row.name, {
      name: row.name,
      runs: row.runs,
      balls: row.balls,
      fours: row.fours,
      sixes: row.sixes,
      wickets: 0,
      runsConceded: 0,
      legalBalls: 0,
    });
  }
  for (const row of bowling) {
    const existing = players.get(row.name) ?? {
      name: row.name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      wickets: 0,
      runsConceded: 0,
      legalBalls: 0,
    };
    existing.wickets = row.wickets;
    existing.runsConceded = row.runs;
    existing.legalBalls = row.legalBalls;
    players.set(row.name, existing);
  }

  const topBatting = matchBatting[0];
  const topScorer = topBatting ? (players.get(topBatting.name) ?? null) : null;
  const bestBowlerRow = inningsBowling[0];
  const bestBowler = bestBowlerRow ? (players.get(bestBowlerRow.name) ?? null) : null;

  const completedOvers = innings
    ? overScores.filter((row) => (innings.status === "completed" ? true : row.over < match.current_over))
    : [];
  const lastOver = completedOvers.at(-1) ?? null;

  const fours = innings ? inningsBatting.reduce((sum, row) => sum + row.fours, 0) : 0;
  const sixes = innings ? inningsBatting.reduce((sum, row) => sum + row.sixes, 0) : 0;

  const battingByName = new Map(matchBatting.map((row) => [row.name, row]));
  const strikerName = state?.batting.striker ?? null;
  const strikerRow = strikerName ? battingByName.get(strikerName) : undefined;
  const striker = strikerName
    ? { name: strikerName, runs: strikerRow?.runs ?? 0, balls: strikerRow?.balls ?? 0 }
    : null;

  const leaderRow = leaders[0] ?? null;
  const latestSummary = summaries.at(-1) ?? null;

  const legalBalls = innings?.legal_balls ?? 0;
  const totalBalls = match.format_overs * 6;
  const ballsRemaining = Math.max(0, totalBalls - legalBalls);
  const target = innings?.target ?? null;

  return {
    match: {
      teams: [match.team_a, match.team_b],
      venue: match.venue,
      status: match.status,
      formatOvers: match.format_overs,
      result: match.result,
    },
    innings: innings
      ? {
          number: innings.innings,
          battingTeam: innings.batting_team,
          bowlingTeam: innings.bowling_team,
          runs: innings.runs,
          wickets: innings.wickets,
          overs: formatOvers(legalBalls),
          legalBalls,
          runRate: round2(legalBalls === 0 ? 0 : (innings.runs * 6) / legalBalls),
          target,
          ballsRemaining,
          requiredRate:
            target === null ? null : requiredRunRate(target, innings.runs, legalBalls, totalBalls),
          status: innings.status,
        }
      : null,
    firstInnings: firstInnings
      ? {
          team: firstInnings.batting_team,
          runs: firstInnings.runs,
          wickets: firstInnings.wickets,
          overs: formatOvers(firstInnings.legal_balls),
        }
      : null,
    currentOver: match.current_over,
    topScorer,
    bestBowler,
    lastOver,
    lastWicket: lastWicketBall
      ? {
          batter: lastWicketBall.dismissed ?? lastWicketBall.batter,
          bowler: lastWicketBall.bowler,
          type: dismissalLabel(lastWicketBall.wicketType),
          runs: lastWicketBall.score.runs,
          wickets: lastWicketBall.score.wickets,
          overs: lastWicketBall.score.overs,
        }
      : null,
    boundaries: { fours, sixes },
    striker,
    leader: leaderRow
      ? {
          name: leaderRow.name,
          points: leaderRow.points,
          predictions: leaderRow.predictions,
          exact: leaderRow.exact,
        }
      : null,
    latestSummary,
    players: [...players.values()],
  };
}

function findPlayer(question: string, facts: AskFacts): PlayerFact | null {
  const lower = question.toLowerCase();
  let best: PlayerFact | null = null;
  for (const player of facts.players) {
    if (lower.includes(player.name.toLowerCase()) && (!best || player.name.length > best.name.length)) {
      best = player;
    }
  }
  return best;
}

export function detectIntent(question: string, facts: AskFacts): AskIntent {
  const q = question.toLowerCase().trim();
  if (!q) return "unknown";

  if (/\b(leaderboard|leader board|top fan|fan table|rank|prediction (table|points|leader))\b/.test(q)) {
    return "leaderboard";
  }

  // Other matches, tournaments and historical seasons are not in the store.
  if (isOutOfScope(q)) {
    return "unknown";
  }

  // Predictions and anything outside the stored match are refused.
  if (
    /\b(will|would|predict|weather|tomorrow)\b/.test(q) &&
    !/\b(need|needs|required|require)\b/.test(q)
  ) {
    return "unknown";
  }

  const player = findPlayer(question, facts);
  if (player) {
    if (/\b(wicket|wickets|bowling|bowl|economy)\b/.test(q)) return "player_bowling";
    return "player_batting";
  }

  // "How many runs did <unknown player> score?" is about a player we do not
  // have; do not fob the fan off with the team score.
  const mentionsTeam = facts.match.teams.some((team) => q.includes(team.toLowerCase()));
  if (
    !mentionsTeam &&
    /\b(?:did|does|has|had)\s+(?!they\b|he\b|she\b|the\b|a\b|an\b|team\b|batters?\b|bowlers?\b)[a-z][a-z.'-]+(?:\s+[a-z][a-z.'-]+){0,2}\s+(?:score|scored|take|taken|make|made|hit)\b/.test(
      q,
    )
  ) {
    return "unknown";
  }

  if (/\b(required|needed|need)\b.*\b(rate|rrr)\b|\brrr\b/.test(q)) return "required_rate";
  if (/\b(target|to win|runs to win|need to win)\b/.test(q)) return "target";
  if (/\b(run rate|scoring rate|runs per over|rr)\b/.test(q)) return "run_rate";
  if (/\b(top scorer|highest scorer|most runs|leading (run )?scorer)\b/.test(q)) return "top_scorer";
  if (/\b(last wicket|latest wicket|who got out|who was out|last dismissal)\b/.test(q)) {
    return "last_wicket";
  }
  if (/\b(last over|previous over|recent over)\b/.test(q)) return "last_over";
  if (/\b(boundar|fours|sixes|how many 4s|how many 6s)\b/.test(q)) return "boundaries";
  if (/\b(best bowler|top bowler|most wickets|leading wicket)\b/.test(q)) return "best_bowler";
  if (/\b(wickets|all out|how many .* out)\b/.test(q)) return "wickets";
  if (/\b(who won|who is winning|winner|match result|result|match over)\b/.test(q)) return "result";
  if (/\b(striker|on strike|who is batting|at the crease|batting now)\b/.test(q)) return "striker";
  if (/\b(how many overs|overs left|overs remaining|which over|what over)\b/.test(q)) return "overs";
  if (/\b(summary|highlight)\b/.test(q)) return "summary";
  if (/\b(score|scorecard|how many runs|match situation|total)\b/.test(q)) return "score";
  return "unknown";
}

function answerIntent(intent: AskIntent, facts: AskFacts, question: string): string {
  const innings = facts.innings;
  const noData = "No balls have been bowled in this match yet, so there is nothing to report.";
  const player = findPlayer(question, facts);

  switch (intent) {
    case "score": {
      if (!innings) return noData;
      if (facts.match.status === "completed" && facts.match.result) {
        return `${facts.match.result} ${innings.battingTeam} finished on ${innings.runs}/${innings.wickets} after ${innings.overs} overs.`;
      }
      let answer = `${innings.battingTeam} are ${innings.runs}/${innings.wickets} after ${innings.overs} overs, scoring at ${innings.runRate} runs per over.`;
      if (innings.target !== null) {
        const need = Math.max(0, innings.target - innings.runs);
        answer += ` Chasing ${innings.target}, they need ${need} runs from ${innings.ballsRemaining} balls.`;
      }
      return answer;
    }
    case "top_scorer": {
      const top = facts.topScorer;
      if (!top || top.runs === 0) return "No runs have been scored yet, so there is no top scorer.";
      return `${top.name} is the top scorer with ${count(top.runs, "run")} from ${count(top.balls, "ball")}, including ${count(top.fours, "four")} and ${count(top.sixes, "six", "sixes")}.`;
    }
    case "wickets": {
      if (!innings) return noData;
      return `${innings.battingTeam} have lost ${count(innings.wickets, "wicket")} after ${innings.overs} overs.`;
    }
    case "run_rate": {
      if (!innings) return noData;
      return `The run rate is ${innings.runRate} runs per over (${innings.runs} runs from ${innings.overs} overs).`;
    }
    case "required_rate": {
      if (!innings || innings.target === null) {
        return "There is no target yet — the first innings is still in progress.";
      }
      const need = Math.max(0, innings.target - innings.runs);
      if (need === 0) return `${innings.battingTeam} have already passed the target.`;
      return `${innings.battingTeam} need ${need} runs from ${innings.ballsRemaining} balls, a required rate of ${innings.requiredRate ?? 0} runs per over.`;
    }
    case "last_over": {
      if (!facts.lastOver) return "No over has been completed yet.";
      return `Over ${facts.lastOver.over} went for ${facts.lastOver.runs} runs.`;
    }
    case "last_wicket": {
      if (!facts.lastWicket) return "No wicket has fallen yet.";
      const wicket = facts.lastWicket;
      return `${wicket.batter} was dismissed ${wicket.type} off ${wicket.bowler}, at ${wicket.runs}/${wicket.wickets}.`;
    }
    case "boundaries": {
      if (facts.boundaries.fours === 0 && facts.boundaries.sixes === 0) {
        return "No boundaries have been hit in this innings yet.";
      }
      return `${count(facts.boundaries.fours, "four")} and ${count(facts.boundaries.sixes, "six", "sixes")} have been hit in this innings.`;
    }
    case "best_bowler": {
      const bowler = facts.bestBowler;
      if (!bowler) return "No bowler has bowled yet in this innings.";
      if (bowler.wickets === 0) {
        return `No bowler has taken a wicket yet. ${bowler.name} has conceded ${count(bowler.runsConceded, "run")} from ${formatOvers(bowler.legalBalls)} overs.`;
      }
      return `${bowler.name} leads the bowling with ${count(bowler.wickets, "wicket")} for ${count(bowler.runsConceded, "run")} from ${formatOvers(bowler.legalBalls)} overs.`;
    }
    case "player_batting": {
      if (!player) return REFUSAL;
      if (player.balls === 0 && player.legalBalls === 0) {
        return `I don't have any batting or bowling figures for ${player.name} in this match yet.`;
      }
      if (player.balls === 0) {
        return `${player.name} has not batted yet in this match, but has taken ${count(player.wickets, "wicket")} for ${count(player.runsConceded, "run")} from ${formatOvers(player.legalBalls)} overs.`;
      }
      let answer = `${player.name} has ${count(player.runs, "run")} from ${count(player.balls, "ball")} (${count(player.fours, "four")}, ${count(player.sixes, "six", "sixes")}) in this match.`;
      if (player.legalBalls > 0) {
        answer += ` With the ball: ${count(player.wickets, "wicket")} for ${count(player.runsConceded, "run")}.`;
      }
      return answer;
    }
    case "player_bowling": {
      if (!player) return REFUSAL;
      if (player.legalBalls === 0) return `${player.name} has not bowled in this match.`;
      return `${player.name} has taken ${count(player.wickets, "wicket")} for ${count(player.runsConceded, "run")} from ${formatOvers(player.legalBalls)} overs.`;
    }
    case "leaderboard": {
      if (!facts.leader) return "No predictions have been scored yet, so the leaderboard is empty.";
      return `${facts.leader.name} leads the fan leaderboard with ${count(facts.leader.points, "point")} from ${count(facts.leader.predictions, "scored prediction")}, including ${count(facts.leader.exact, "exact bucket")}.`;
    }
    case "result": {
      if (facts.match.result) return `${facts.match.result}.`;
      if (!innings) return noData;
      let answer = `The match is still live. ${innings.battingTeam} are ${innings.runs}/${innings.wickets} after ${innings.overs} overs.`;
      if (innings.target !== null) {
        answer += ` They need ${Math.max(0, innings.target - innings.runs)} runs from ${innings.ballsRemaining} balls.`;
      }
      return answer;
    }
    case "target": {
      if (!innings || innings.target === null) {
        return "There is no target yet — the first innings is still in progress.";
      }
      return `The target is ${innings.target}. ${innings.battingTeam} need ${Math.max(0, innings.target - innings.runs)} runs from ${innings.ballsRemaining} balls.`;
    }
    case "striker": {
      if (!facts.striker) return "No batter is at the crease right now.";
      return `${facts.striker.name} is on strike on ${facts.striker.runs} runs from ${facts.striker.balls} balls.`;
    }
    case "overs": {
      if (!innings) return noData;
      return `${innings.overs} overs have been bowled in this innings; the match is in over ${facts.currentOver} of ${facts.match.formatOvers}.`;
    }
    case "summary": {
      if (!facts.latestSummary) return "The innings summary appears when an innings ends.";
      const highlights = facts.latestSummary.highlights.map((line) => `• ${line}`).join(" ");
      return `${facts.latestSummary.summary} ${highlights}`;
    }
    case "unknown":
    default:
      return REFUSAL;
  }
}

const REPHRASE_SYSTEM = `You are Krikbuzz's cricket match analyst.
Rewrite the VERIFIED ANSWER as one or two friendly sentences.
Rules:
- Use ONLY the numbers, names and facts in FACTS and VERIFIED ANSWER.
- Never add a statistic, player, team or prediction that is not in FACTS.
- Never change a number.
- If you cannot rewrite it faithfully, return VERIFIED ANSWER unchanged.
- No emojis, no markdown.`;

const CLASSIFY_SYSTEM = `Classify the cricket fan's question into exactly one label:
score, top_scorer, wickets, run_rate, required_rate, last_over, last_wicket, boundaries,
best_bowler, player_batting, player_bowling, leaderboard, result, target, striker, overs,
summary, unknown.
Reply with the label only, lowercase, no punctuation.`;

/**
 * Grounded Q&A. The answer is assembled from SQL results, so every number is
 * real. The model is only allowed to (a) classify an unrecognised question into
 * a supported intent and (b) rephrase an already-correct answer. A numeric
 * guard rejects any rephrase that introduces a number not present in the facts.
 */
export class AskService {
  constructor(
    private readonly store: Store,
    private readonly llm: LlmClient,
  ) {}

  async ask(matchId: string, question: string): Promise<AskResponse> {
    const match = await this.store.getMatch(matchId);
    if (!match) throw new AppError(404, "Match not found");
    const facts = await buildFacts(this.store, match);

    let intent = detectIntent(question, facts);
    if (intent === "unknown" && this.llm.enabled && !isOutOfScope(question)) {
      const classified = await this.classify(question);
      if (classified && classified !== "unknown") intent = classified;
    }

    const verified = answerIntent(intent, facts, question);

    if (this.llm.enabled && intent !== "unknown" && !verified.startsWith("I can only answer")) {
      const rephrased = cleanOneLine(
        await this.llm.complete(
          REPHRASE_SYSTEM,
          `FACTS:\n${JSON.stringify(facts)}\n\nVERIFIED ANSWER:\n${verified}\n\nQUESTION:\n${question}`,
          { maxTokens: 140, temperature: 0.2 },
        ),
      );
      if (
        rephrased &&
        rephrased.length <= 400 &&
        !/not_in_data|i (do not|don't) know|cannot answer/i.test(rephrased) &&
        numbersAreGrounded(rephrased, facts)
      ) {
        return { answer: rephrased, intent, grounded: true };
      }
    }

    return { answer: verified, intent, grounded: true };
  }

  private async classify(question: string): Promise<AskIntent | null> {
    const label = await this.llm.complete(CLASSIFY_SYSTEM, question, {
      maxTokens: 8,
      temperature: 0,
    });
    if (!label) return null;
    const normalized = label.trim().toLowerCase().replace(/[^a-z_]/g, "");
    return (KNOWN_INTENTS as string[]).includes(normalized) ? (normalized as AskIntent) : null;
  }
}

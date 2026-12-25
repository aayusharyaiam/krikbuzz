import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import {
  bucketForRuns,
  formatOvers,
  openPredictionFor,
  pointsForPrediction,
  runRate,
  type Ball,
  type BattingStat,
  type BowlingStat,
  type Bucket,
  type ChatMessage,
  type ExtraType,
  type InningsState,
  type InningsSummary,
  type LeaderboardEntry,
  type MatchState,
  type OpenPrediction,
  type Prediction,
  type PublicUser,
  type Role,
  type Score,
} from "@krikbuzz/shared";
import { parseSimState, type SimState } from "../game/sim-state.js";
import type { Database, SqlExecutor } from "./database.js";

/**
 * How many demo cycles of ball-by-ball history to keep. The simulator writes
 * a delivery every couple of seconds, so without a cap the balls table would
 * grow by tens of thousands of rows a day and outgrow free-tier Postgres
 * storage. A cycle is about eight minutes, so twelve cycles let a fan who was
 * away for roughly an hour and a half still replay every missed ball.
 */
export const RETAIN_BALL_CYCLES = 12;

/* ────────────────────────────── row types ────────────────────────────── */

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  role: Role;
  created_at: string;
}

export interface MatchRow {
  id: string;
  name: string;
  team_a: string;
  team_b: string;
  venue: string;
  format_overs: number;
  status: "live" | "completed";
  current_innings: number;
  current_over: number;
  cycle: number;
  result: string | null;
  previous_result: string | null;
  sim_state: string | null;
  created_at: string;
  updated_at: string;
}

export interface InningsRow {
  match_id: string;
  cycle: number;
  innings: number;
  batting_team: string;
  bowling_team: string;
  runs: number;
  wickets: number;
  legal_balls: number;
  target: number | null;
  status: "live" | "completed";
}

interface BallRow {
  match_id: string;
  seq: number;
  cycle: number;
  innings: number;
  over_number: number;
  ball_in_over: number;
  legal: number;
  batter: string;
  bowler: string;
  runs_batter: number;
  extras: number;
  extra_type: string | null;
  total_runs: number;
  wicket: number;
  wicket_type: string | null;
  dismissed: string | null;
  score_runs: number;
  score_wickets: number;
  score_legal_balls: number;
  commentary: string | null;
  commentary_status: string;
  created_at: string;
}

interface PredictionRow {
  id: string;
  match_id: string;
  user_id: string;
  cycle: number;
  innings: number;
  over_number: number;
  bucket: Bucket;
  points: number | null;
  scored: number;
  created_at: string;
  user_name?: string;
}

interface ChatRow {
  id: string;
  match_id: string;
  user_id: string;
  text: string;
  created_at: string;
  name?: string;
}

interface SummaryRow {
  id: string;
  match_id: string;
  cycle: number;
  innings: number;
  summary: string;
  highlights: string;
  created_at: string;
}

export interface PushSubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface OverScoreRow {
  over: number;
  runs: number;
}

/* ────────────────────────────── mappers ────────────────────────────── */

export function mapUser(row: UserRow): PublicUser {
  return { id: row.id, email: row.email, name: row.name, role: row.role, createdAt: row.created_at };
}

function mapBall(row: BallRow): Ball {
  const legalBalls = row.score_legal_balls;
  return {
    matchId: row.match_id,
    seq: row.seq,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over_number,
    ballInOver: row.ball_in_over,
    legal: row.legal === 1,
    batter: row.batter,
    bowler: row.bowler,
    runs: row.runs_batter,
    extras: row.extras,
    extraType: (row.extra_type as ExtraType | null) ?? null,
    totalRuns: row.total_runs,
    wicket: row.wicket === 1,
    wicketType: row.wicket_type,
    dismissed: row.dismissed,
    score: {
      runs: row.score_runs,
      wickets: row.score_wickets,
      overs: formatOvers(legalBalls),
      legalBalls,
      runRate: runRate(row.score_runs, legalBalls),
    },
    commentary: row.commentary,
    commentarySource:
      row.commentary === null ? null : row.commentary_status === "ready" ? "ai" : "template",
    createdAt: row.created_at,
  };
}

export function mapInnings(row: InningsRow): InningsState {
  return {
    matchId: row.match_id,
    cycle: row.cycle,
    innings: row.innings,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    runs: row.runs,
    wickets: row.wickets,
    legalBalls: row.legal_balls,
    overs: formatOvers(row.legal_balls),
    runRate: runRate(row.runs, row.legal_balls),
    target: row.target,
    status: row.status,
  };
}

export interface BallPosition {
  seq: number;
  cycle: number;
  innings: number;
  over: number;
}

/** The over open for predictions, derived from the match row and its last ball. */
export function openPredictionOf(match: MatchRow, last: BallPosition | undefined): OpenPrediction {
  return openPredictionFor({
    completed: match.status === "completed",
    cycle: match.cycle,
    innings: match.current_innings,
    over: match.current_over,
    overStarted:
      last !== undefined &&
      last.cycle === match.cycle &&
      last.innings === match.current_innings &&
      last.over === match.current_over,
    formatOvers: match.format_overs,
  });
}

function mapPrediction(row: PredictionRow): Prediction {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    userName: row.user_name,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over_number,
    bucket: row.bucket,
    points: row.points,
    scored: row.scored === 1,
    createdAt: row.created_at,
  };
}

function mapChat(row: ChatRow): ChatMessage {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    name: row.name ?? "Fan",
    text: row.text,
    createdAt: row.created_at,
  };
}

function mapSummary(row: SummaryRow): InningsSummary {
  let highlights: string[] = [];
  try {
    const parsed = JSON.parse(row.highlights) as unknown;
    if (Array.isArray(parsed)) highlights = parsed.filter((h): h is string => typeof h === "string");
  } catch {
    // ignore malformed JSON
  }
  return {
    id: row.id,
    matchId: row.match_id,
    cycle: row.cycle,
    innings: row.innings,
    summary: row.summary,
    highlights,
    createdAt: row.created_at,
  };
}

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  if (code === "23505") return true;
  const message = error instanceof Error ? error.message : String(error);
  return /duplicate key value violates unique constraint|UNIQUE constraint failed/i.test(message);
}

export class UniqueViolationError extends Error {
  constructor(message = "Already exists") {
    super(message);
    this.name = "UniqueViolationError";
  }
}

/* ────────────────────────────── store ────────────────────────────── */

export class Store {
  /**
   * Routes every query to the active transaction client when inside
   * `transaction()`, so nested store calls are atomic without threading a
   * client through every method signature.
   */
  private readonly txContext = new AsyncLocalStorage<SqlExecutor>();

  constructor(private readonly db: Database) {}

  get dialect(): Database["dialect"] {
    return this.db.dialect;
  }

  async close(): Promise<void> {
    try {
      await this.db.close();
    } catch {
      // already closed
    }
  }

  /** Async transaction; nested calls join the outer transaction. */
  transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.txContext.getStore()) return fn();
    return this.db.transaction((tx) => this.txContext.run(tx, fn));
  }

  private executor(): SqlExecutor {
    return this.txContext.getStore() ?? this.db;
  }

  private all<T>(sql: string, ...params: unknown[]): Promise<T[]> {
    return this.executor().query<T>(sql, params);
  }

  private async get<T>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    const rows = await this.all<T>(sql, ...params);
    return rows[0];
  }

  private async run(sql: string, ...params: unknown[]): Promise<void> {
    await this.executor().query(sql, params);
  }

  /* ── users ── */

  async createUser(input: { email: string; passwordHash: string; name: string; role: Role }): Promise<PublicUser> {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    try {
      await this.run(
        "INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
        id,
        input.email,
        input.passwordHash,
        input.name,
        input.role,
        createdAt,
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw new UniqueViolationError("Email is already registered");
      throw error;
    }
    return { id, email: input.email, name: input.name, role: input.role, createdAt };
  }

  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.run("UPDATE users SET password_hash = $1 WHERE id = $2", passwordHash, id);
  }

  findUserByEmail(email: string): Promise<UserRow | undefined> {
    return this.get<UserRow>("SELECT * FROM users WHERE email = $1", email.toLowerCase());
  }

  findUserById(id: string): Promise<UserRow | undefined> {
    return this.get<UserRow>("SELECT * FROM users WHERE id = $1", id);
  }

  /* ── matches ── */

  async ensureMatch(input: {
    id: string;
    name: string;
    teamA: string;
    teamB: string;
    venue: string;
    formatOvers: number;
  }): Promise<void> {
    const now = new Date().toISOString();
    await this.transaction(async () => {
      await this.run(
        `INSERT INTO matches (id, name, team_a, team_b, venue, format_overs, status, current_innings, current_over, cycle, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'live', 1, 1, 1, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        input.id,
        input.name,
        input.teamA,
        input.teamB,
        input.venue,
        input.formatOvers,
        now,
        now,
      );
      // Locked, so two instances booting together cannot both create innings 1.
      const match = (await this.getMatchForUpdate(input.id))!;
      const innings = await this.getInnings(input.id, match.cycle, match.current_innings);
      if (!innings) {
        await this.createInnings({
          matchId: input.id,
          cycle: match.cycle,
          innings: 1,
          battingTeam: match.team_a,
          bowlingTeam: match.team_b,
          target: null,
        });
      }
    });
  }

  getMatch(id: string): Promise<MatchRow | undefined> {
    return this.get<MatchRow>("SELECT * FROM matches WHERE id = $1", id);
  }

  /** Same as getMatch but takes a row lock; call inside a transaction. */
  getMatchForUpdate(id: string): Promise<MatchRow | undefined> {
    return this.get<MatchRow>("SELECT * FROM matches WHERE id = $1 FOR UPDATE", id);
  }

  /** Shared lock: holds back the next ball while a prediction is checked and saved. */
  getMatchForShare(id: string): Promise<MatchRow | undefined> {
    return this.get<MatchRow>("SELECT * FROM matches WHERE id = $1 FOR SHARE", id);
  }

  listMatches(): Promise<MatchRow[]> {
    return this.all<MatchRow>("SELECT * FROM matches ORDER BY created_at ASC");
  }

  getInnings(matchId: string, cycle: number, innings: number): Promise<InningsRow | undefined> {
    return this.get<InningsRow>(
      "SELECT * FROM innings WHERE match_id = $1 AND cycle = $2 AND innings = $3",
      matchId,
      cycle,
      innings,
    );
  }

  async createInnings(input: {
    matchId: string;
    cycle: number;
    innings: number;
    battingTeam: string;
    bowlingTeam: string;
    target: number | null;
  }): Promise<void> {
    await this.run(
      `INSERT INTO innings (match_id, cycle, innings, batting_team, bowling_team, runs, wickets, legal_balls, target, status)
       VALUES ($1, $2, $3, $4, $5, 0, 0, 0, $6, 'live')
       ON CONFLICT (match_id, cycle, innings) DO UPDATE SET
         batting_team = EXCLUDED.batting_team,
         bowling_team = EXCLUDED.bowling_team,
         runs = 0,
         wickets = 0,
         legal_balls = 0,
         target = EXCLUDED.target,
         status = 'live'`,
      input.matchId,
      input.cycle,
      input.innings,
      input.battingTeam,
      input.bowlingTeam,
      input.target,
    );
  }

  async updateInnings(
    matchId: string,
    cycle: number,
    innings: number,
    patch: { runs: number; wickets: number; legalBalls: number; status: "live" | "completed" },
  ): Promise<void> {
    await this.run(
      "UPDATE innings SET runs = $1, wickets = $2, legal_balls = $3, status = $4 WHERE match_id = $5 AND cycle = $6 AND innings = $7",
      patch.runs,
      patch.wickets,
      patch.legalBalls,
      patch.status,
      matchId,
      cycle,
      innings,
    );
  }

  async updateMatchProgress(
    matchId: string,
    patch: { currentInnings: number; currentOver: number; status: "live" | "completed"; result: string | null },
  ): Promise<void> {
    await this.run(
      "UPDATE matches SET current_innings = $1, current_over = $2, status = $3, result = $4, updated_at = $5 WHERE id = $6",
      patch.currentInnings,
      patch.currentOver,
      patch.status,
      patch.result,
      new Date().toISOString(),
      matchId,
    );
  }

  async setSimState(matchId: string, state: SimState | null): Promise<void> {
    await this.run(
      "UPDATE matches SET sim_state = $1, updated_at = $2 WHERE id = $3",
      state ? JSON.stringify(state) : null,
      new Date().toISOString(),
      matchId,
    );
  }

  /** Start a fresh demo cycle; sequence numbers keep increasing. */
  startNewCycle(matchId: string, options: { onlyIfCompleted?: boolean } = {}): Promise<MatchRow> {
    return this.transaction(async () => {
      const match = await this.getMatchForUpdate(matchId);
      if (!match) throw new Error("Match not found");
      // Another instance already restarted the demo.
      if (options.onlyIfCompleted && match.status !== "completed") return match;
      const cycle = match.cycle + 1;
      await this.run(
        `UPDATE matches SET cycle = $1, current_innings = 1, current_over = 1, status = 'live', previous_result = result, result = NULL, sim_state = NULL, updated_at = $2 WHERE id = $3`,
        cycle,
        new Date().toISOString(),
        matchId,
      );
      await this.run("DELETE FROM innings WHERE match_id = $1 AND cycle = $2", matchId, cycle);

      // Bound the busiest table on long-running and free-tier deployments.
      // Older cycles are dropped at rollover; the retained cycles still carry
      // the highest seq, so numbering keeps increasing.
      const oldestKeptCycle = cycle - RETAIN_BALL_CYCLES + 1;
      if (oldestKeptCycle > 1) {
        await this.run(
          "DELETE FROM balls WHERE match_id = $1 AND cycle < $2",
          matchId,
          oldestKeptCycle,
        );
      }
      await this.createInnings({
        matchId,
        cycle,
        innings: 1,
        battingTeam: match.team_a,
        bowlingTeam: match.team_b,
        target: null,
      });
      return (await this.getMatch(matchId))!;
    });
  }

  async getMatchState(id: string): Promise<MatchState | null> {
    const match = await this.getMatch(id);
    if (!match) return null;
    const [innings, lastBall] = await Promise.all([
      this.getInnings(id, match.cycle, match.current_innings),
      this.lastBallPosition(id),
    ]);
    const sim = parseSimState(match.sim_state);
    const score: Score = innings
      ? {
          runs: innings.runs,
          wickets: innings.wickets,
          overs: formatOvers(innings.legal_balls),
          legalBalls: innings.legal_balls,
          runRate: runRate(innings.runs, innings.legal_balls),
        }
      : { runs: 0, wickets: 0, overs: "0.0", legalBalls: 0, runRate: 0 };
    return {
      id: match.id,
      name: match.name,
      teamA: match.team_a,
      teamB: match.team_b,
      venue: match.venue,
      formatOvers: match.format_overs,
      status: match.status,
      currentInnings: match.current_innings,
      currentOver: match.current_over,
      cycle: match.cycle,
      result: match.result,
      previousResult: match.previous_result,
      openPrediction: openPredictionOf(match, lastBall),
      innings: innings ? mapInnings(innings) : null,
      score,
      lastSeq: lastBall?.seq ?? 0,
      batting: {
        striker: sim?.striker ?? null,
        nonStriker: sim?.nonStriker ?? null,
        bowler: sim?.bowler ?? null,
      },
    };
  }

  /* ── balls ── */

  /** Where the latest delivery sits; tells us whether the current over has started. */
  lastBallPosition(matchId: string): Promise<BallPosition | undefined> {
    return this.get<BallPosition>(
      "SELECT seq, cycle, innings, over_number AS over FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1",
      matchId,
    );
  }

  async maxSeq(matchId: string): Promise<number> {
    const row = await this.get<{ max_seq: number }>(
      "SELECT COALESCE(MAX(seq), 0)::int AS max_seq FROM balls WHERE match_id = $1",
      matchId,
    );
    return Number(row?.max_seq ?? 0);
  }

  async insertBall(input: {
    matchId: string;
    seq: number;
    cycle: number;
    innings: number;
    over: number;
    ballInOver: number;
    legal: boolean;
    batter: string;
    bowler: string;
    runsBatter: number;
    extras: number;
    extraType: ExtraType;
    totalRuns: number;
    wicket: boolean;
    wicketType: string | null;
    dismissed: string | null;
    scoreRuns: number;
    scoreWickets: number;
    scoreLegalBalls: number;
    createdAt: string;
  }): Promise<Ball> {
    const row = await this.get<BallRow>(
      `INSERT INTO balls (match_id, seq, cycle, innings, over_number, ball_in_over, legal, batter, bowler, runs_batter, extras, extra_type, total_runs, wicket, wicket_type, dismissed, score_runs, score_wickets, score_legal_balls, commentary, commentary_status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, NULL, 'pending', $20)
       RETURNING *`,
      input.matchId,
      input.seq,
      input.cycle,
      input.innings,
      input.over,
      input.ballInOver,
      input.legal ? 1 : 0,
      input.batter,
      input.bowler,
      input.runsBatter,
      input.extras,
      input.extraType,
      input.totalRuns,
      input.wicket ? 1 : 0,
      input.wicketType,
      input.dismissed,
      input.scoreRuns,
      input.scoreWickets,
      input.scoreLegalBalls,
      input.createdAt,
    );
    return mapBall(row!);
  }

  async getBall(matchId: string, seq: number): Promise<Ball | undefined> {
    const row = await this.get<BallRow>("SELECT * FROM balls WHERE match_id = $1 AND seq = $2", matchId, seq);
    return row ? mapBall(row) : undefined;
  }

  async listBallsSince(matchId: string, since: number, limit?: number): Promise<Ball[]> {
    const rows =
      limit !== undefined
        ? await this.all<BallRow>(
            "SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3",
            matchId,
            since,
            limit,
          )
        : await this.all<BallRow>(
            "SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC",
            matchId,
            since,
          );
    return rows.map(mapBall);
  }

  async listRecentBalls(matchId: string, limit: number): Promise<Ball[]> {
    const rows = await this.all<BallRow>(
      "SELECT * FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT $2",
      matchId,
      limit,
    );
    return rows.reverse().map(mapBall);
  }

  async setBallCommentary(
    matchId: string,
    seq: number,
    text: string,
    status: "ready" | "fallback" = "ready",
  ): Promise<void> {
    await this.run(
      "UPDATE balls SET commentary = $1, commentary_status = $2 WHERE match_id = $3 AND seq = $4",
      text,
      status,
      matchId,
      seq,
    );
  }

  async getOverRuns(matchId: string, cycle: number, innings: number, over: number): Promise<number> {
    const row = await this.get<{ runs: number }>(
      "SELECT COALESCE(SUM(total_runs), 0)::int AS runs FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_number = $4",
      matchId,
      cycle,
      innings,
      over,
    );
    return Number(row?.runs ?? 0);
  }

  async getBattingCard(matchId: string, cycle: number, innings?: number): Promise<BattingStat[]> {
    const sql = `SELECT batter AS name,
              SUM(runs_batter)::int AS runs,
              SUM(CASE WHEN extra_type IS NULL OR extra_type = 'noball' THEN 1 ELSE 0 END)::int AS balls,
              SUM(CASE WHEN runs_batter = 4 AND extra_type IS NULL THEN 1 ELSE 0 END)::int AS fours,
              SUM(CASE WHEN runs_batter = 6 AND extra_type IS NULL THEN 1 ELSE 0 END)::int AS sixes,
              MAX(CASE WHEN wicket = 1 AND dismissed = batter
                       THEN CASE WHEN wicket_type = 'run out' THEN wicket_type ELSE wicket_type || ' b ' || bowler END
                  END) AS dismissal
       FROM balls
       WHERE match_id = $1 AND cycle = $2${innings === undefined ? "" : " AND innings = $3"}
       GROUP BY batter
       ORDER BY runs DESC, balls ASC`;
    const rows =
      innings === undefined
        ? await this.all<BattingStat>(sql, matchId, cycle)
        : await this.all<BattingStat>(sql, matchId, cycle, innings);
    return rows.map((row) => ({
      name: row.name,
      runs: Number(row.runs),
      balls: Number(row.balls),
      fours: Number(row.fours),
      sixes: Number(row.sixes),
      dismissal: row.dismissal ?? null,
    }));
  }

  async getBowlingCard(matchId: string, cycle: number, innings?: number): Promise<BowlingStat[]> {
    const sql = `SELECT bowler AS name,
              SUM(CASE WHEN legal = 1 THEN 1 ELSE 0 END)::int AS "legalBalls",
              SUM(total_runs)::int AS runs,
              SUM(CASE WHEN wicket = 1 AND wicket_type <> 'run out' THEN 1 ELSE 0 END)::int AS wickets
       FROM balls
       WHERE match_id = $1 AND cycle = $2${innings === undefined ? "" : " AND innings = $3"}
       GROUP BY bowler
       ORDER BY wickets DESC, runs ASC`;
    const rows =
      innings === undefined
        ? await this.all<BowlingStat>(sql, matchId, cycle)
        : await this.all<BowlingStat>(sql, matchId, cycle, innings);
    return rows.map((row) => ({
      name: row.name,
      legalBalls: Number(row.legalBalls),
      runs: Number(row.runs),
      wickets: Number(row.wickets),
    }));
  }

  async getLastWicket(matchId: string, cycle: number, innings?: number): Promise<Ball | undefined> {
    const row =
      innings === undefined
        ? await this.get<BallRow>(
            "SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 AND wicket = 1 ORDER BY seq DESC LIMIT 1",
            matchId,
            cycle,
          )
        : await this.get<BallRow>(
            "SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 AND wicket = 1 AND innings = $3 ORDER BY seq DESC LIMIT 1",
            matchId,
            cycle,
            innings,
          );
    return row ? mapBall(row) : undefined;
  }

  async getOverScores(matchId: string, cycle: number, innings: number): Promise<OverScoreRow[]> {
    const rows = await this.all<OverScoreRow>(
      `SELECT over_number AS over, SUM(total_runs)::int AS runs
       FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3
       GROUP BY over_number ORDER BY over_number ASC`,
      matchId,
      cycle,
      innings,
    );
    return rows.map((row) => ({ over: Number(row.over), runs: Number(row.runs) }));
  }

  /** All player names that have appeared in the current cycle. */
  async getPlayerNames(matchId: string, cycle: number): Promise<string[]> {
    const rows = await this.all<{ name: string }>(
      `SELECT DISTINCT name FROM (
         SELECT batter AS name FROM balls WHERE match_id = $1 AND cycle = $2
         UNION
         SELECT bowler AS name FROM balls WHERE match_id = $3 AND cycle = $4
       ) AS players ORDER BY name ASC`,
      matchId,
      cycle,
      matchId,
      cycle,
    );
    return rows.map((row) => row.name);
  }

  /* ── predictions ── */

  async createPrediction(input: {
    matchId: string;
    userId: string;
    cycle: number;
    innings: number;
    over: number;
    bucket: Bucket;
  }): Promise<Prediction> {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    try {
      await this.run(
        "INSERT INTO predictions (id, match_id, user_id, cycle, innings, over_number, bucket, points, scored, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, 0, $8)",
        id,
        input.matchId,
        input.userId,
        input.cycle,
        input.innings,
        input.over,
        input.bucket,
        createdAt,
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw new UniqueViolationError("You already predicted this over");
      throw error;
    }
    const row = await this.get<PredictionRow>(
      "SELECT p.*, u.name AS user_name FROM predictions p JOIN users u ON u.id = p.user_id WHERE p.id = $1",
      id,
    );
    return mapPrediction(row!);
  }

  /** A fan's predictions from `cycle` on, which includes one already made for the next match. */
  async getUserPredictions(
    matchId: string,
    userId: string,
    cycle: number,
    innings?: number,
  ): Promise<Prediction[]> {
    const rows = await this.all<PredictionRow>(
      "SELECT p.*, u.name AS user_name FROM predictions p JOIN users u ON u.id = p.user_id WHERE p.match_id = $1 AND p.user_id = $2 AND p.cycle >= $3 AND ($4::int IS NULL OR p.innings = $4::int) ORDER BY p.cycle ASC, p.innings ASC, p.over_number ASC",
      matchId,
      userId,
      cycle,
      innings ?? null,
    );
    return rows.map(mapPrediction);
  }

  /**
   * Score every unscored prediction for a completed over. Returns the runs and
   * per-user results so the caller can broadcast them. Runs inside the caller's
   * transaction when there is one.
   */
  scoreOver(
    matchId: string,
    cycle: number,
    innings: number,
    over: number,
  ): Promise<{
    runs: number;
    bucket: Bucket;
    results: { userId: string; name: string; bucket: Bucket; points: number }[];
  }> {
    return this.transaction(async () => {
      const runs = await this.getOverRuns(matchId, cycle, innings, over);
      const bucket = bucketForRuns(runs);
      const pending = await this.all<PredictionRow & { user_name: string }>(
        `SELECT p.*, u.name AS user_name FROM predictions p JOIN users u ON u.id = p.user_id
         WHERE p.match_id = $1 AND p.cycle = $2 AND p.innings = $3 AND p.over_number = $4 AND p.scored = 0`,
        matchId,
        cycle,
        innings,
        over,
      );
      const results: { userId: string; name: string; bucket: Bucket; points: number }[] = [];
      for (const row of pending) {
        const points = pointsForPrediction(row.bucket, runs);
        await this.run("UPDATE predictions SET points = $1, scored = 1 WHERE id = $2", points, row.id);
        results.push({ userId: row.user_id, name: row.user_name, bucket: row.bucket, points });
      }
      results.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
      return { runs, bucket, results };
    });
  }

  async leaderboard(matchId: string, limit = 50): Promise<LeaderboardEntry[]> {
    const rows = await this.all<{
      userId: string;
      name: string;
      points: number;
      predictions: number;
      exact: number;
    }>(
      `SELECT u.id AS "userId", u.name AS name,
              SUM(COALESCE(p.points, 0))::int AS points,
              COUNT(*)::int AS predictions,
              SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END)::int AS exact
       FROM predictions p JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1 AND p.scored = 1
       GROUP BY u.id
       ORDER BY points DESC, exact DESC, MIN(p.created_at) ASC, LOWER(u.name) ASC, u.id ASC
       LIMIT $2`,
      matchId,
      limit,
    );
    return rows.map((row, index) => ({
      userId: row.userId,
      name: row.name,
      points: Number(row.points),
      predictions: Number(row.predictions),
      exact: Number(row.exact),
      rank: index + 1,
    }));
  }

  /* ── chat ── */

  async insertChat(input: { matchId: string; userId: string; text: string }): Promise<ChatMessage> {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    await this.run(
      "INSERT INTO chat_messages (id, match_id, user_id, text, created_at) VALUES ($1, $2, $3, $4, $5)",
      id,
      input.matchId,
      input.userId,
      input.text,
      createdAt,
    );
    const user = await this.findUserById(input.userId);
    return {
      id,
      matchId: input.matchId,
      userId: input.userId,
      name: user?.name ?? "Fan",
      text: input.text,
      createdAt,
    };
  }

  async listChat(matchId: string, limit = 60): Promise<ChatMessage[]> {
    const rows = await this.all<ChatRow>(
      `SELECT c.*, u.name AS name FROM chat_messages c JOIN users u ON u.id = c.user_id
       WHERE c.match_id = $1 ORDER BY c.seq DESC LIMIT $2`,
      matchId,
      limit,
    );
    return rows.reverse().map(mapChat);
  }

  /* ── push subscriptions ── */

  async savePushSubscription(matchId: string, sub: PushSubscriptionRow): Promise<void> {
    await this.run(
      `INSERT INTO push_subscriptions (endpoint, match_id, p256dh, auth, created_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE SET match_id = EXCLUDED.match_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
      sub.endpoint,
      matchId,
      sub.p256dh,
      sub.auth,
      new Date().toISOString(),
    );
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    await this.run("DELETE FROM push_subscriptions WHERE endpoint = $1", endpoint);
  }

  listPushSubscriptions(matchId: string): Promise<PushSubscriptionRow[]> {
    return this.all<PushSubscriptionRow>(
      "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE match_id = $1",
      matchId,
    );
  }

  /* ── leases and persisted settings ── */

  /**
   * Take or renew a time-bound lease. Only one holder can own a name until it
   * expires, which is how a single instance drives the demo simulator. The
   * database clock decides expiry, so instance clock skew does not matter.
   */
  async acquireLease(name: string, holder: string, ttlMs: number): Promise<boolean> {
    const row = await this.get<{ holder: string }>(
      `INSERT INTO leases (name, holder, expires_at)
       VALUES ($1, $2, (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint + $3::int)
       ON CONFLICT (name) DO UPDATE SET holder = EXCLUDED.holder, expires_at = EXCLUDED.expires_at
       WHERE leases.holder = EXCLUDED.holder
          OR leases.expires_at < (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
       RETURNING holder`,
      name,
      holder,
      Math.round(ttlMs),
    );
    return row?.holder === holder;
  }

  async releaseLease(name: string, holder: string): Promise<void> {
    await this.run("DELETE FROM leases WHERE name = $1 AND holder = $2", name, holder);
  }

  /** Store a value once; every instance then reads the same stored value. */
  async getOrCreateMeta(key: string, create: () => string): Promise<string> {
    const read = () => this.get<{ value: string }>("SELECT value FROM meta WHERE key = $1", key);
    const existing = await read();
    if (existing) return existing.value;
    await this.run("INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING", key, create());
    return (await read())!.value;
  }

  /* ── summaries ── */

  async insertSummary(input: {
    matchId: string;
    cycle: number;
    innings: number;
    summary: string;
    highlights: string[];
  }): Promise<InningsSummary> {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    await this.run(
      "INSERT INTO innings_summaries (id, match_id, cycle, innings, summary, highlights, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      id,
      input.matchId,
      input.cycle,
      input.innings,
      input.summary,
      JSON.stringify(input.highlights),
      createdAt,
    );
    return { id, ...input, createdAt };
  }

  async listSummaries(matchId: string, cycle?: number): Promise<InningsSummary[]> {
    const rows =
      cycle === undefined
        ? await this.all<SummaryRow>(
            "SELECT * FROM innings_summaries WHERE match_id = $1 ORDER BY seq ASC",
            matchId,
          )
        : await this.all<SummaryRow>(
            "SELECT * FROM innings_summaries WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC",
            matchId,
            cycle,
          );
    return rows.map(mapSummary);
  }
}

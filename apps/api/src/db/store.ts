import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  bucketForRuns,
  formatOvers,
  pointsForPrediction,
  runRate,
  type Ball,
  type Bucket,
  type ChatMessage,
  type ExtraType,
  type InningsState,
  type InningsSummary,
  type LeaderboardEntry,
  type MatchState,
  type Prediction,
  type PublicUser,
  type Role,
  type Score,
} from "@krikbuzz/shared";
import { parseSimState, type SimState } from "../game/sim-state.js";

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

export interface BattingStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
}

export interface BowlingStat {
  name: string;
  legalBalls: number;
  runs: number;
  wickets: number;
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
  const message = error instanceof Error ? error.message : String(error);
  return /UNIQUE constraint failed/i.test(message);
}

export class UniqueViolationError extends Error {
  constructor(message = "Already exists") {
    super(message);
    this.name = "UniqueViolationError";
  }
}

/* ────────────────────────────── store ────────────────────────────── */

export class Store {
  private txDepth = 0;

  constructor(private readonly db: DatabaseSync) {}

  close(): void {
    try {
      this.db.close();
    } catch {
      // already closed
    }
  }

  /** Synchronous transaction; nested calls join the outer transaction. */
  transaction<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      this.txDepth += 1;
      try {
        return fn();
      } finally {
        this.txDepth -= 1;
      }
    }
    this.db.exec("BEGIN IMMEDIATE");
    this.txDepth = 1;
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback failure
      }
      throw error;
    } finally {
      this.txDepth = 0;
    }
  }

  private all<T>(sql: string, ...params: (string | number | null)[]): T[] {
    return this.db.prepare(sql).all(...params) as unknown as T[];
  }

  private get<T>(sql: string, ...params: (string | number | null)[]): T | undefined {
    return this.db.prepare(sql).get(...params) as unknown as T | undefined;
  }

  private run(sql: string, ...params: (string | number | null)[]): void {
    this.db.prepare(sql).run(...params);
  }

  /* ── users ── */

  createUser(input: { email: string; passwordHash: string; name: string; role: Role }): PublicUser {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    try {
      this.run(
        "INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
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

  findUserByEmail(email: string): UserRow | undefined {
    return this.get<UserRow>("SELECT * FROM users WHERE email = ?", email.toLowerCase());
  }

  findUserById(id: string): UserRow | undefined {
    return this.get<UserRow>("SELECT * FROM users WHERE id = ?", id);
  }

  /* ── matches ── */

  ensureMatch(input: {
    id: string;
    name: string;
    teamA: string;
    teamB: string;
    venue: string;
    formatOvers: number;
  }): void {
    const now = new Date().toISOString();
    this.transaction(() => {
      const existing = this.getMatch(input.id);
      if (!existing) {
        this.run(
          `INSERT INTO matches (id, name, team_a, team_b, venue, format_overs, status, current_innings, current_over, cycle, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'live', 1, 1, 1, ?, ?)`,
          input.id,
          input.name,
          input.teamA,
          input.teamB,
          input.venue,
          input.formatOvers,
          now,
          now,
        );
      }
      const match = this.getMatch(input.id)!;
      const innings = this.getInnings(input.id, match.cycle, match.current_innings);
      if (!innings) {
        this.createInnings({
          matchId: input.id,
          cycle: match.cycle,
          innings: 1,
          battingTeam: input.teamA,
          bowlingTeam: input.teamB,
          target: null,
        });
      }
    });
  }

  getMatch(id: string): MatchRow | undefined {
    return this.get<MatchRow>("SELECT * FROM matches WHERE id = ?", id);
  }

  listMatches(): MatchRow[] {
    return this.all<MatchRow>("SELECT * FROM matches ORDER BY created_at ASC");
  }

  getInnings(matchId: string, cycle: number, innings: number): InningsRow | undefined {
    return this.get<InningsRow>(
      "SELECT * FROM innings WHERE match_id = ? AND cycle = ? AND innings = ?",
      matchId,
      cycle,
      innings,
    );
  }

  createInnings(input: {
    matchId: string;
    cycle: number;
    innings: number;
    battingTeam: string;
    bowlingTeam: string;
    target: number | null;
  }): void {
    this.run(
      `INSERT OR REPLACE INTO innings (match_id, cycle, innings, batting_team, bowling_team, runs, wickets, legal_balls, target, status)
       VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, 'live')`,
      input.matchId,
      input.cycle,
      input.innings,
      input.battingTeam,
      input.bowlingTeam,
      input.target,
    );
  }

  updateInnings(
    matchId: string,
    cycle: number,
    innings: number,
    patch: { runs: number; wickets: number; legalBalls: number; status: "live" | "completed" },
  ): void {
    this.run(
      "UPDATE innings SET runs = ?, wickets = ?, legal_balls = ?, status = ? WHERE match_id = ? AND cycle = ? AND innings = ?",
      patch.runs,
      patch.wickets,
      patch.legalBalls,
      patch.status,
      matchId,
      cycle,
      innings,
    );
  }

  updateMatchProgress(
    matchId: string,
    patch: { currentInnings: number; currentOver: number; status: "live" | "completed"; result: string | null },
  ): void {
    this.run(
      "UPDATE matches SET current_innings = ?, current_over = ?, status = ?, result = ?, updated_at = ? WHERE id = ?",
      patch.currentInnings,
      patch.currentOver,
      patch.status,
      patch.result,
      new Date().toISOString(),
      matchId,
    );
  }

  setSimState(matchId: string, state: SimState | null): void {
    this.run(
      "UPDATE matches SET sim_state = ?, updated_at = ? WHERE id = ?",
      state ? JSON.stringify(state) : null,
      new Date().toISOString(),
      matchId,
    );
  }

  /** Start a fresh demo cycle; sequence numbers keep increasing. */
  startNewCycle(matchId: string): MatchRow {
    return this.transaction(() => {
      const match = this.getMatch(matchId);
      if (!match) throw new Error("Match not found");
      const cycle = match.cycle + 1;
      this.run(
        `UPDATE matches SET cycle = ?, current_innings = 1, current_over = 1, status = 'live', result = NULL, sim_state = NULL, updated_at = ? WHERE id = ?`,
        cycle,
        new Date().toISOString(),
        matchId,
      );
      this.run("DELETE FROM innings WHERE match_id = ? AND cycle = ?", matchId, cycle);
      this.createInnings({
        matchId,
        cycle,
        innings: 1,
        battingTeam: match.team_a,
        bowlingTeam: match.team_b,
        target: null,
      });
      return this.getMatch(matchId)!;
    });
  }

  getMatchState(id: string): MatchState | null {
    const match = this.getMatch(id);
    if (!match) return null;
    const innings = this.getInnings(id, match.cycle, match.current_innings);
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
      innings: innings ? mapInnings(innings) : null,
      score,
      lastSeq: this.maxSeq(id),
      batting: {
        striker: sim?.striker ?? null,
        nonStriker: sim?.nonStriker ?? null,
        bowler: sim?.bowler ?? null,
      },
    };
  }

  /* ── balls ── */

  maxSeq(matchId: string): number {
    const row = this.get<{ max_seq: number | null }>(
      "SELECT MAX(seq) AS max_seq FROM balls WHERE match_id = ?",
      matchId,
    );
    return row?.max_seq ?? 0;
  }

  insertBall(input: {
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
  }): Ball {
    this.run(
      `INSERT INTO balls (match_id, seq, cycle, innings, over_number, ball_in_over, legal, batter, bowler, runs_batter, extras, extra_type, total_runs, wicket, wicket_type, dismissed, score_runs, score_wickets, score_legal_balls, commentary, commentary_status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'pending', ?)`,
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
    const row = this.get<BallRow>("SELECT * FROM balls WHERE match_id = ? AND seq = ?", input.matchId, input.seq)!;
    return mapBall(row);
  }

  getBall(matchId: string, seq: number): Ball | undefined {
    const row = this.get<BallRow>("SELECT * FROM balls WHERE match_id = ? AND seq = ?", matchId, seq);
    return row ? mapBall(row) : undefined;
  }

  listBallsSince(matchId: string, since: number, limit?: number): Ball[] {
    const rows =
      limit !== undefined
        ? this.all<BallRow>(
            "SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?",
            matchId,
            since,
            limit,
          )
        : this.all<BallRow>("SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC", matchId, since);
    return rows.map(mapBall);
  }

  listRecentBalls(matchId: string, limit: number): Ball[] {
    const rows = this.all<BallRow>(
      "SELECT * FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT ?",
      matchId,
      limit,
    );
    return rows.reverse().map(mapBall);
  }

  setBallCommentary(matchId: string, seq: number, text: string, status: "ready" | "fallback" = "ready"): void {
    this.run(
      "UPDATE balls SET commentary = ?, commentary_status = ? WHERE match_id = ? AND seq = ?",
      text,
      status,
      matchId,
      seq,
    );
  }

  getOverRuns(matchId: string, cycle: number, innings: number, over: number): number {
    const row = this.get<{ runs: number | null }>(
      "SELECT SUM(total_runs) AS runs FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? AND over_number = ?",
      matchId,
      cycle,
      innings,
      over,
    );
    return row?.runs ?? 0;
  }

  getBattingCard(matchId: string, cycle: number, innings?: number): BattingStat[] {
    const where = innings === undefined ? "" : " AND innings = ?";
    const params: (string | number)[] = innings === undefined ? [matchId, cycle] : [matchId, cycle, innings];
    return this.all<BattingStat>(
      `SELECT batter AS name,
              SUM(runs_batter) AS runs,
              SUM(CASE WHEN extra_type IS NULL OR extra_type = 'noball' THEN 1 ELSE 0 END) AS balls,
              SUM(CASE WHEN runs_batter = 4 AND extra_type IS NULL THEN 1 ELSE 0 END) AS fours,
              SUM(CASE WHEN runs_batter = 6 AND extra_type IS NULL THEN 1 ELSE 0 END) AS sixes
       FROM balls
       WHERE match_id = ? AND cycle = ?${where}
       GROUP BY batter
       ORDER BY runs DESC, balls ASC`,
      ...params,
    );
  }

  getBowlingCard(matchId: string, cycle: number, innings?: number): BowlingStat[] {
    const where = innings === undefined ? "" : " AND innings = ?";
    const params: (string | number)[] = innings === undefined ? [matchId, cycle] : [matchId, cycle, innings];
    return this.all<BowlingStat>(
      `SELECT bowler AS name,
              SUM(CASE WHEN legal = 1 THEN 1 ELSE 0 END) AS legalBalls,
              SUM(total_runs) AS runs,
              SUM(CASE WHEN wicket = 1 AND wicket_type <> 'run out' THEN 1 ELSE 0 END) AS wickets
       FROM balls
       WHERE match_id = ? AND cycle = ?${where}
       GROUP BY bowler
       ORDER BY wickets DESC, runs ASC`,
      ...params,
    );
  }

  getLastWicket(matchId: string, cycle: number, innings?: number): Ball | undefined {
    const where = innings === undefined ? "" : " AND innings = ?";
    const params: (string | number)[] = innings === undefined ? [matchId, cycle] : [matchId, cycle, innings];
    const row = this.get<BallRow>(
      `SELECT * FROM balls WHERE match_id = ? AND cycle = ? AND wicket = 1${where} ORDER BY seq DESC LIMIT 1`,
      ...params,
    );
    return row ? mapBall(row) : undefined;
  }

  getOverScores(matchId: string, cycle: number, innings: number): OverScoreRow[] {
    return this.all<OverScoreRow>(
      `SELECT over_number AS over, SUM(total_runs) AS runs
       FROM balls WHERE match_id = ? AND cycle = ? AND innings = ?
       GROUP BY over_number ORDER BY over_number ASC`,
      matchId,
      cycle,
      innings,
    );
  }

  /** All player names that have appeared in the current cycle. */
  getPlayerNames(matchId: string, cycle: number): string[] {
    const rows = this.all<{ name: string }>(
      `SELECT DISTINCT name FROM (
         SELECT batter AS name FROM balls WHERE match_id = ? AND cycle = ?
         UNION
         SELECT bowler AS name FROM balls WHERE match_id = ? AND cycle = ?
       ) ORDER BY name ASC`,
      matchId,
      cycle,
      matchId,
      cycle,
    );
    return rows.map((row) => row.name);
  }

  /* ── predictions ── */

  createPrediction(input: {
    matchId: string;
    userId: string;
    cycle: number;
    innings: number;
    over: number;
    bucket: Bucket;
  }): Prediction {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    try {
      this.run(
        "INSERT INTO predictions (id, match_id, user_id, cycle, innings, over_number, bucket, points, scored, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)",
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
    const row = this.get<PredictionRow>(
      "SELECT p.*, u.name AS user_name FROM predictions p JOIN users u ON u.id = p.user_id WHERE p.id = ?",
      id,
    )!;
    return mapPrediction(row);
  }

  getUserPredictions(matchId: string, userId: string, cycle: number, innings: number): Prediction[] {
    const rows = this.all<PredictionRow>(
      "SELECT p.*, u.name AS user_name FROM predictions p JOIN users u ON u.id = p.user_id WHERE p.match_id = ? AND p.user_id = ? AND p.cycle = ? AND p.innings = ? ORDER BY p.over_number ASC",
      matchId,
      userId,
      cycle,
      innings,
    );
    return rows.map(mapPrediction);
  }

  /**
   * Score every unscored prediction for a completed over. Returns the runs and
   * per-user results so the caller can broadcast them. Must be called inside a
   * transaction (or its own single statements remain atomic via the caller).
   */
  scoreOver(
    matchId: string,
    cycle: number,
    innings: number,
    over: number,
  ): { runs: number; bucket: Bucket; results: { userId: string; name: string; bucket: Bucket; points: number }[] } {
    return this.transaction(() => {
      const runs = this.getOverRuns(matchId, cycle, innings, over);
      const bucket = bucketForRuns(runs);
      const pending = this.all<PredictionRow & { user_name: string }>(
        `SELECT p.*, u.name AS user_name FROM predictions p JOIN users u ON u.id = p.user_id
         WHERE p.match_id = ? AND p.cycle = ? AND p.innings = ? AND p.over_number = ? AND p.scored = 0`,
        matchId,
        cycle,
        innings,
        over,
      );
      const results = pending.map((row) => {
        const points = pointsForPrediction(row.bucket, runs);
        this.run("UPDATE predictions SET points = ?, scored = 1 WHERE id = ?", points, row.id);
        return { userId: row.user_id, name: row.user_name, bucket: row.bucket, points };
      });
      results.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
      return { runs, bucket, results };
    });
  }

  leaderboard(matchId: string, limit = 50): LeaderboardEntry[] {
    const rows = this.all<{
      userId: string;
      name: string;
      points: number;
      predictions: number;
      exact: number;
    }>(
      `SELECT u.id AS userId, u.name AS name,
              SUM(COALESCE(p.points, 0)) AS points,
              COUNT(*) AS predictions,
              SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exact
       FROM predictions p JOIN users u ON u.id = p.user_id
       WHERE p.match_id = ? AND p.scored = 1
       GROUP BY u.id
       ORDER BY points DESC, exact DESC, MIN(p.created_at) ASC, LOWER(u.name) ASC, u.id ASC
       LIMIT ?`,
      matchId,
      limit,
    );
    return rows.map((row, index) => ({ ...row, rank: index + 1 }));
  }

  /* ── chat ── */

  insertChat(input: { matchId: string; userId: string; text: string }): ChatMessage {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.run(
      "INSERT INTO chat_messages (id, match_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)",
      id,
      input.matchId,
      input.userId,
      input.text,
      createdAt,
    );
    const user = this.findUserById(input.userId);
    return {
      id,
      matchId: input.matchId,
      userId: input.userId,
      name: user?.name ?? "Fan",
      text: input.text,
      createdAt,
    };
  }

  listChat(matchId: string, limit = 60): ChatMessage[] {
    const rows = this.all<ChatRow>(
      `SELECT c.*, u.name AS name FROM chat_messages c JOIN users u ON u.id = c.user_id
       WHERE c.match_id = ? ORDER BY c.created_at DESC, c.rowid DESC LIMIT ?`,
      matchId,
      limit,
    );
    return rows.reverse().map(mapChat);
  }

  /* ── summaries ── */

  insertSummary(input: {
    matchId: string;
    cycle: number;
    innings: number;
    summary: string;
    highlights: string[];
  }): InningsSummary {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.run(
      "INSERT INTO innings_summaries (id, match_id, cycle, innings, summary, highlights, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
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

  listSummaries(matchId: string, cycle?: number): InningsSummary[] {
    const rows =
      cycle === undefined
        ? this.all<SummaryRow>(
            "SELECT * FROM innings_summaries WHERE match_id = ? ORDER BY created_at ASC, rowid ASC",
            matchId,
          )
        : this.all<SummaryRow>(
            "SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY created_at ASC, rowid ASC",
            matchId,
            cycle,
          );
    return rows.map(mapSummary);
  }
}

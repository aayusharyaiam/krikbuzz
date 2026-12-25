import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

/**
 * PostgreSQL schema. The same DDL runs on Neon (hosted Postgres, the default
 * when DATABASE_URL is set) and on PGlite (an embedded Postgres used for local
 * development and the test suite, so no database server is required there).
 */
const SCHEMA = `
-- Instances that boot together take turns; concurrent DDL can otherwise fail.
SELECT pg_advisory_xact_lock(720431);
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('fan','admin')),
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS matches (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  team_a           TEXT NOT NULL,
  team_b           TEXT NOT NULL,
  venue            TEXT NOT NULL,
  format_overs     INTEGER NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('live','completed')),
  current_innings  INTEGER NOT NULL DEFAULT 1,
  current_over     INTEGER NOT NULL DEFAULT 1,
  cycle            INTEGER NOT NULL DEFAULT 1,
  result           TEXT,
  sim_state        TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS innings (
  match_id     TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle        INTEGER NOT NULL,
  innings      INTEGER NOT NULL,
  batting_team TEXT NOT NULL,
  bowling_team TEXT NOT NULL,
  runs         INTEGER NOT NULL DEFAULT 0,
  wickets      INTEGER NOT NULL DEFAULT 0,
  legal_balls  INTEGER NOT NULL DEFAULT 0,
  target       INTEGER,
  status       TEXT NOT NULL CHECK (status IN ('live','completed')),
  PRIMARY KEY (match_id, cycle, innings)
);

CREATE TABLE IF NOT EXISTS balls (
  match_id          TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq               INTEGER NOT NULL,
  cycle             INTEGER NOT NULL,
  innings           INTEGER NOT NULL,
  over_number       INTEGER NOT NULL,
  ball_in_over      INTEGER NOT NULL,
  legal             INTEGER NOT NULL,
  batter            TEXT NOT NULL,
  bowler            TEXT NOT NULL,
  runs_batter       INTEGER NOT NULL DEFAULT 0,
  extras            INTEGER NOT NULL DEFAULT 0,
  extra_type        TEXT,
  total_runs        INTEGER NOT NULL DEFAULT 0,
  wicket            INTEGER NOT NULL DEFAULT 0,
  wicket_type       TEXT,
  dismissed         TEXT,
  score_runs        INTEGER NOT NULL,
  score_wickets     INTEGER NOT NULL,
  score_legal_balls INTEGER NOT NULL,
  commentary        TEXT,
  commentary_status TEXT NOT NULL DEFAULT 'pending',
  created_at        TEXT NOT NULL,
  PRIMARY KEY (match_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_balls_innings ON balls(match_id, cycle, innings, over_number);
CREATE INDEX IF NOT EXISTS idx_balls_batter ON balls(match_id, cycle, batter);

CREATE TABLE IF NOT EXISTS predictions (
  id          TEXT PRIMARY KEY,
  match_id    TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cycle       INTEGER NOT NULL,
  innings     INTEGER NOT NULL,
  over_number INTEGER NOT NULL,
  bucket      TEXT NOT NULL CHECK (bucket IN ('0-5','6-10','11+')),
  points      INTEGER,
  scored      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  UNIQUE (match_id, cycle, innings, over_number, user_id)
);

CREATE INDEX IF NOT EXISTS idx_predictions_user ON predictions(match_id, user_id);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         TEXT PRIMARY KEY,
  seq        BIGSERIAL,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_match ON chat_messages(match_id, seq);

CREATE TABLE IF NOT EXISTS innings_summaries (
  id         TEXT PRIMARY KEY,
  seq        BIGSERIAL,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle      INTEGER NOT NULL,
  innings    INTEGER NOT NULL,
  summary    TEXT NOT NULL,
  highlights TEXT NOT NULL,
  created_at TEXT NOT NULL
);

ALTER TABLE matches ADD COLUMN IF NOT EXISTS previous_result TEXT;

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_match ON push_subscriptions(match_id);

-- Time-bound ownership of singleton jobs (the demo simulator) across instances.
CREATE TABLE IF NOT EXISTS leases (
  name       TEXT PRIMARY KEY,
  holder     TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export interface SqlExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<T[]>;
}

export interface Database extends SqlExecutor {
  readonly dialect: "postgres" | "pglite";
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

class PgDatabase implements Database {
  readonly dialect = "postgres" as const;
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({
      connectionString,
      max: 8,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    // An idle client error must not crash the process.
    this.pool.on("error", (error) => {
      console.error("[db] idle client error", error.message);
    });
  }

  async query<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
    const result = await this.pool.query(sql, params as unknown[]);
    return result.rows as T[];
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const tx: SqlExecutor = {
        query: async <R>(sql: string, params: readonly unknown[] = []) => {
          const result = await client.query(sql, params as unknown[]);
          return result.rows as R[];
        },
      };
      const result = await fn(tx);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore rollback failure
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

class PGliteDatabase implements Database {
  readonly dialect = "pglite" as const;
  /** PGlite is single-connection; serialize operations so transactions are isolated. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly pg: PGlite) {}

  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  query<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
    return this.runExclusive(async () => {
      const result = await this.pg.query<T>(sql, params as unknown[]);
      return result.rows;
    });
  }

  exec(sql: string): Promise<void> {
    return this.runExclusive(async () => {
      await this.pg.exec(sql);
    });
  }

  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    return this.runExclusive(() =>
      this.pg.transaction(async (tx) => {
        const executor: SqlExecutor = {
          query: async <R>(sql: string, params: readonly unknown[] = []) => {
            const result = await tx.query<R>(sql, params as unknown[]);
            return result.rows;
          },
        };
        return fn(executor);
      }),
    );
  }

  async close(): Promise<void> {
    await this.runExclusive(() => this.pg.close());
  }
}

export interface OpenDatabaseOptions {
  /** Hosted Postgres connection string (e.g. Neon). Takes precedence. */
  databaseUrl?: string;
  /** PGlite data directory. Defaults to embedded memory when empty. */
  dataDir?: string;
}

export async function openDatabase(options: OpenDatabaseOptions = {}): Promise<Database> {
  const url = options.databaseUrl?.trim();
  let db: Database;

  if (url) {
    db = new PgDatabase(url);
  } else {
    const dataDir = options.dataDir?.trim();
    if (dataDir && dataDir !== ":memory:") {
      fs.mkdirSync(path.dirname(dataDir), { recursive: true });
      db = new PGliteDatabase(new PGlite(dataDir));
    } else {
      db = new PGliteDatabase(new PGlite());
    }
  }

  try {
    await db.exec(SCHEMA);
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
  return db;
}

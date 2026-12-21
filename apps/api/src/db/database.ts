import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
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
  match_id         TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq              INTEGER NOT NULL,
  cycle            INTEGER NOT NULL,
  innings          INTEGER NOT NULL,
  over_number      INTEGER NOT NULL,
  ball_in_over     INTEGER NOT NULL,
  legal            INTEGER NOT NULL,
  batter           TEXT NOT NULL,
  bowler           TEXT NOT NULL,
  runs_batter      INTEGER NOT NULL DEFAULT 0,
  extras           INTEGER NOT NULL DEFAULT 0,
  extra_type       TEXT,
  total_runs       INTEGER NOT NULL DEFAULT 0,
  wicket           INTEGER NOT NULL DEFAULT 0,
  wicket_type      TEXT,
  dismissed        TEXT,
  score_runs       INTEGER NOT NULL,
  score_wickets    INTEGER NOT NULL,
  score_legal_balls INTEGER NOT NULL,
  commentary       TEXT,
  commentary_status TEXT NOT NULL DEFAULT 'pending',
  created_at       TEXT NOT NULL,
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
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_match ON chat_messages(match_id, created_at);

CREATE TABLE IF NOT EXISTS innings_summaries (
  id         TEXT PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle      INTEGER NOT NULL,
  innings    INTEGER NOT NULL,
  summary    TEXT NOT NULL,
  highlights TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export function openDatabase(file: string): DatabaseSync {
  if (file !== ":memory:") {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  if (file !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = NORMAL;");
  }
  db.exec(SCHEMA);
  return db;
}

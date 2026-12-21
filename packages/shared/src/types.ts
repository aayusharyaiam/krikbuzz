/** Roles are enforced server-side; the client only uses them for affordances. */
export type Role = "fan" | "admin";

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: string;
}

/** Prediction buckets, in scoring order. */
export const BUCKETS = ["0-5", "6-10", "11+"] as const;
export type Bucket = (typeof BUCKETS)[number];

export type ExtraType = "wide" | "noball" | null;

export interface Score {
  runs: number;
  wickets: number;
  /** Overs as displayed, e.g. "9.3" — legal balls only. */
  overs: string;
  legalBalls: number;
  runRate: number;
}

export interface Ball {
  matchId: string;
  /** Monotonic per match, never reused across demo cycles. */
  seq: number;
  cycle: number;
  innings: number;
  /** Over number, 1-based. */
  over: number;
  /** Legal-ball position within the over, 1..6 (0 before the first legal ball). */
  ballInOver: number;
  legal: boolean;
  batter: string;
  bowler: string;
  /** Runs credited to the batter. */
  runs: number;
  extras: number;
  extraType: ExtraType;
  totalRuns: number;
  wicket: boolean;
  wicketType: string | null;
  dismissed: string | null;
  score: Score;
  commentary: string | null;
  createdAt: string;
}

export interface InningsState {
  matchId: string;
  cycle: number;
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  status: "live" | "completed";
}

export interface MatchState {
  id: string;
  name: string;
  teamA: string;
  teamB: string;
  venue: string;
  formatOvers: number;
  status: "live" | "completed";
  currentInnings: number;
  currentOver: number;
  cycle: number;
  result: string | null;
  innings: InningsState | null;
  score: Score;
  lastSeq: number;
  batting: { striker: string | null; nonStriker: string | null; bowler: string | null };
}

export interface Prediction {
  id: string;
  matchId: string;
  userId: string;
  userName?: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: Bucket;
  points: number | null;
  scored: boolean;
  createdAt: string;
}

export interface LeaderboardEntry {
  userId: string;
  name: string;
  points: number;
  predictions: number;
  exact: number;
  /** Best single-over hit, useful for tie-breaks in the UI. */
  rank: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

export interface InningsSummary {
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  summary: string;
  highlights: string[];
  createdAt: string;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export interface BallsResponse {
  balls: Ball[];
  latestSeq: number;
}

export interface AskResponse {
  answer: string;
  /** Which grounded intent answered the question. */
  intent: string;
  /** True when the answer was assembled from stored match data. */
  grounded: boolean;
}

export type WsMessage =
  | ({ type: "ball" } & Ball)
  | { type: "commentary"; matchId: string; seq: number; text: string }
  | { type: "chat"; matchId: string; message: ChatMessage }
  | { type: "leaderboard"; matchId: string; entries: LeaderboardEntry[] }
  | {
      type: "prediction_result";
      matchId: string;
      innings: number;
      over: number;
      runs: number;
      bucket: Bucket;
      results: { userId: string; name: string; bucket: Bucket; points: number }[];
    }
  | { type: "innings_summary"; matchId: string; summary: InningsSummary }
  | { type: "match_state"; matchId: string; state: MatchState }
  | { type: "match_reset"; matchId: string; cycle: number; state: MatchState }
  | { type: "hello"; matchId: string; seq: number; state: MatchState };

export interface MatchListResponse {
  matches: MatchState[];
}

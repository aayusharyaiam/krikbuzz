import type { Ball, ChatMessage, InningsCard, InningsSummary, LeaderboardEntry, MatchState } from "@krikbuzz/shared";
import type { MatchBundle } from "./api";

const AUTH_KEY = "krikbuzz.auth.v1";
const cacheKey = (matchId: string) => `krikbuzz.scorecard.v2.${matchId}`;

export interface StoredAuth {
  token: string;
  user: { id: string; email: string; name: string; role: "fan" | "admin" };
}

export function loadAuth(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAuth;
    if (!parsed || typeof parsed.token !== "string" || !parsed.user) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveAuth(auth: StoredAuth | null): void {
  try {
    if (auth) localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
    else localStorage.removeItem(AUTH_KEY);
  } catch {
    // Storage can be unavailable (private mode); auth still works in memory.
  }
}

export interface CachedScorecard {
  state: MatchState;
  recentBalls: Ball[];
  leaderboard: LeaderboardEntry[];
  chat: ChatMessage[];
  summaries: InningsSummary[];
  scorecard: InningsCard[];
  savedAt: string;
}

export function saveScorecard(matchId: string, bundle: Omit<MatchBundle, "myPredictions" | "serverTime">): void {
  try {
    const cached: CachedScorecard = {
      state: bundle.state,
      recentBalls: bundle.recentBalls.slice(-24),
      leaderboard: bundle.leaderboard.slice(0, 20),
      chat: bundle.chat.slice(-30),
      summaries: bundle.summaries,
      scorecard: bundle.scorecard,
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(cacheKey(matchId), JSON.stringify(cached));
  } catch {
    // Best-effort only.
  }
}

export function loadScorecard(matchId: string): CachedScorecard | null {
  try {
    const raw = localStorage.getItem(cacheKey(matchId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedScorecard;
    if (!parsed || !parsed.state || !Array.isArray(parsed.recentBalls) || !Array.isArray(parsed.scorecard)) return null;
    return parsed;
  } catch {
    return null;
  }
}

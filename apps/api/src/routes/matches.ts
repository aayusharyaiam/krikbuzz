import type { FastifyInstance } from "fastify";
import type { InningsCard, MatchState } from "@krikbuzz/shared";
import { resolveUser } from "../auth/guards.js";
import type { AppContext } from "../context.js";
import type { Store } from "../db/store.js";

function parseIntParam(value: unknown, fallback: number): number {
  if (typeof value !== "string" && typeof value !== "number") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.floor(parsed);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Batting and bowling cards for each innings of a match that has started. */
async function loadScorecard(store: Store, matchId: string, cycle: number): Promise<InningsCard[]> {
  const cards = await Promise.all(
    [1, 2].map(async (number): Promise<InningsCard | null> => {
      const innings = await store.getInnings(matchId, cycle, number);
      if (!innings) return null;
      const [batting, bowling] = await Promise.all([
        store.getBattingCard(matchId, cycle, number),
        store.getBowlingCard(matchId, cycle, number),
      ]);
      return { innings: number, battingTeam: innings.batting_team, batting, bowling };
    }),
  );
  return cards.filter((card) => card !== null);
}

export function registerMatchRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { store, config } = ctx;

  app.get("/api/matches", async () => {
    const matches: MatchState[] = [];
    for (const match of await store.listMatches()) {
      const state = await store.getMatchState(match.id);
      if (state) matches.push(state);
    }
    return { matches };
  });

  app.get("/api/matches/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const state = await store.getMatchState(id);
    if (!state) return reply.code(404).send({ error: "Match not found" });
    return { match: state };
  });

  /** Every ball after `since`, ordered by seq. The core replay endpoint. */
  app.get("/api/matches/:id/balls", async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = request.query as { since?: string; limit?: string };
    const match = await store.getMatch(id);
    if (!match) return reply.code(404).send({ error: "Match not found" });

    const since = Math.max(0, parseIntParam(query.since, 0));
    const limit =
      query.limit !== undefined ? clamp(parseIntParam(query.limit, 500), 1, 5000) : undefined;
    const [balls, latestSeq] = await Promise.all([
      store.listBallsSince(id, since, limit),
      store.maxSeq(id),
    ]);
    return { balls, latestSeq };
  });

  /** Snapshot for the web client: scorecard, recent feed, chat, leaderboard. */
  app.get("/api/matches/:id/state", async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = request.query as { ballLimit?: string };
    if (!(await store.getMatch(id))) return reply.code(404).send({ error: "Match not found" });

    const ballLimit = clamp(parseIntParam(query.ballLimit, 40), 1, 200);
    const user = await resolveUser(request, store, config.jwtSecret);

    // Clients add later balls to this snapshot, so every part of it must stop
    // at the same ball. If one was bowled while we were reading, read again.
    for (let attempt = 0; ; attempt += 1) {
      const match = (await store.getMatch(id))!;
      const [state, recentBalls, leaderboard, chat, summaries, previous, scorecard, myPredictions] = await Promise.all([
        store.getMatchState(id),
        store.listRecentBalls(id, ballLimit),
        store.leaderboard(id, 50),
        store.listChat(id, 60),
        store.listSummaries(id, match.cycle),
        store.listSummaries(id, match.cycle - 1),
        loadScorecard(store, id, match.cycle),
        user ? store.getUserPredictions(id, user.id, match.cycle) : [],
      ]);
      const settled = (await store.lastBallPosition(id))?.seq ?? 0;
      const consistent = state!.cycle === match.cycle && settled === state!.lastSeq;
      if (!consistent && attempt < 4) continue;
      return {
        state,
        recentBalls: recentBalls.filter((ball) => ball.cycle === match.cycle),
        leaderboard,
        chat,
        // The demo restarts at once, so the last match's summaries stay readable.
        summaries: [...previous, ...summaries],
        myPredictions,
        scorecard,
        serverTime: new Date().toISOString(),
      };
    }
  });

  app.get("/api/matches/:id/summaries", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!(await store.getMatch(id))) return reply.code(404).send({ error: "Match not found" });
    return { summaries: await store.listSummaries(id) };
  });
}

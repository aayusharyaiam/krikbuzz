import type { FastifyInstance } from "fastify";
import type { MatchState } from "@krikbuzz/shared";
import { resolveUser } from "../auth/guards.js";
import type { AppContext } from "../context.js";

function parseIntParam(value: unknown, fallback: number): number {
  if (typeof value !== "string" && typeof value !== "number") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.floor(parsed);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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
    const match = await store.getMatch(id);
    if (!match) return reply.code(404).send({ error: "Match not found" });

    const state = await store.getMatchState(id);
    if (!state) return reply.code(404).send({ error: "Match not found" });
    const ballLimit = clamp(parseIntParam(query.ballLimit, 40), 1, 200);
    const user = await resolveUser(request, store, config.jwtSecret);
    const innings = match.current_innings;
    const myPredictions = user
      ? await store.getUserPredictions(id, user.id, match.cycle, innings)
      : [];

    const [recentRaw, leaderboard, chat, summaries, batting, bowling] = await Promise.all([
      store.listRecentBalls(id, ballLimit),
      store.leaderboard(id, 50),
      store.listChat(id, 60),
      store.listSummaries(id, match.cycle),
      store.getBattingCard(id, match.cycle, innings),
      store.getBowlingCard(id, match.cycle, innings),
    ]);
    const recentBalls = recentRaw.filter((ball) => ball.cycle === match.cycle);

    return {
      state,
      recentBalls,
      leaderboard,
      chat,
      summaries,
      myPredictions,
      scorecard: { batting, bowling },
      serverTime: new Date().toISOString(),
    };
  });

  app.get("/api/matches/:id/summaries", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!(await store.getMatch(id))) return reply.code(404).send({ error: "Match not found" });
    return { summaries: await store.listSummaries(id) };
  });
}

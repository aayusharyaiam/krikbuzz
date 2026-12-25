import type { FastifyInstance } from "fastify";
import { BUCKETS, isBucket, type Bucket, type OpenPrediction, type Prediction } from "@krikbuzz/shared";
import type { AppContext } from "../context.js";
import { openPredictionOf, UniqueViolationError } from "../db/store.js";

class LockedError extends Error {
  constructor(readonly open: OpenPrediction) {
    super("Over is locked");
  }
}

const predictionSchema = {
  body: {
    type: "object",
    required: ["innings", "over", "bucket"],
    properties: {
      innings: { type: "integer", minimum: 1, maximum: 2 },
      over: { type: "integer", minimum: 1, maximum: 50 },
      bucket: { type: "string", enum: [...BUCKETS] },
    },
  },
} as const;

export function registerPredictionRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { store, guards } = ctx;

  app.post(
    "/api/matches/:id/predictions",
    { onRequest: guards.requireAuth, schema: predictionSchema },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { innings: number; over: number; bucket: string };
      const user = request.user!;

      if (!isBucket(body.bucket)) {
        return reply.code(400).send({ error: "Bucket must be one of 0-5, 6-10 or 11+" });
      }
      const match = await store.getMatch(id);
      if (!match) return reply.code(404).send({ error: "Match not found" });
      if (body.over > match.format_overs) {
        return reply.code(400).send({ error: `Over must be between 1 and ${match.format_overs}` });
      }

      try {
        // Check and save under one lock on the match row. A ball being bowled at
        // the same moment lands entirely before (over locked) or entirely after
        // (prediction counts); it can never slip in between.
        const prediction = await store.transaction(async () => {
          const locked = (await store.getMatchForShare(id))!;
          const open = openPredictionOf(locked, await store.lastBallPosition(id));
          if (open.innings !== body.innings || open.over !== body.over) {
            throw new LockedError(open);
          }
          return store.createPrediction({
            matchId: id,
            userId: user.id,
            cycle: open.cycle,
            innings: body.innings,
            over: body.over,
            bucket: body.bucket as Bucket,
          });
        });
        return reply.code(201).send({ prediction });
      } catch (error) {
        if (error instanceof LockedError) {
          return reply.code(409).send({
            error: `Over ${body.over} of innings ${body.innings} is locked. Over ${error.open.over} of innings ${error.open.innings} is open.`,
            code: "prediction_locked",
            openOver: error.open.over,
            openInnings: error.open.innings,
          });
        }
        if (error instanceof UniqueViolationError) {
          return reply.code(409).send({
            error: `You already predicted over ${body.over}`,
            code: "prediction_exists",
          });
        }
        throw error;
      }
    },
  );

  app.get(
    "/api/matches/:id/predictions/me",
    { onRequest: guards.requireAuth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as { innings?: string };
      const match = await store.getMatch(id);
      if (!match) return reply.code(404).send({ error: "Match not found" });
      const innings =
        query.innings !== undefined && Number.isFinite(Number(query.innings))
          ? Number(query.innings)
          : undefined;
      const predictions: Prediction[] = await store.getUserPredictions(
        id,
        request.user!.id,
        match.cycle,
        innings,
      );
      return { predictions, cycle: match.cycle };
    },
  );

  app.get("/api/matches/:id/leaderboard", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!(await store.getMatch(id))) return reply.code(404).send({ error: "Match not found" });
    const entries = await store.leaderboard(id, 100);
    // `entries` mirrors `leaderboard` for clients that prefer either name.
    return { leaderboard: entries, entries };
  });
}

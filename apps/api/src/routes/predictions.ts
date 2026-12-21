import type { FastifyInstance } from "fastify";
import { BUCKETS, isBucket, type Prediction } from "@krikbuzz/shared";
import type { AppContext } from "../context.js";
import { UniqueViolationError } from "../db/store.js";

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
  const { store, hub, guards } = ctx;

  app.post(
    "/api/matches/:id/predictions",
    { preHandler: guards.requireAuth, schema: predictionSchema },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { innings: number; over: number; bucket: string };
      const user = request.user!;

      if (!isBucket(body.bucket)) {
        return reply.code(400).send({ error: "Bucket must be one of 0-5, 6-10 or 11+" });
      }
      const match = await store.getMatch(id);
      if (!match) return reply.code(404).send({ error: "Match not found" });
      if (match.status === "completed") {
        return reply.code(409).send({ error: "The match is complete; predictions are closed", code: "prediction_locked" });
      }

      const innings = await store.getInnings(id, match.cycle, match.current_innings);
      if (!innings || innings.status !== "live") {
        return reply.code(409).send({ error: "No live innings right now", code: "prediction_locked" });
      }
      if (body.innings !== match.current_innings) {
        return reply.code(409).send({
          error: `Predictions are only open for the current innings (${match.current_innings})`,
          code: "prediction_locked",
        });
      }
      if (body.over < 1 || body.over > match.format_overs) {
        return reply.code(400).send({ error: `Over must be between 1 and ${match.format_overs}` });
      }

      // Exactly one over is open at a time:
      //  - before the first ball of the current over: that over
      //  - once the current over is underway: the next over
      // Everything else is locked as soon as the target over starts.
      const ballsThisOver = innings.legal_balls % 6;
      const isOpen =
        (body.over === match.current_over && ballsThisOver === 0) ||
        (body.over === match.current_over + 1 && ballsThisOver > 0);

      if (!isOpen) {
        const openOver =
          ballsThisOver === 0 ? match.current_over : Math.min(match.current_over + 1, match.format_overs);
        return reply.code(409).send({
          error: `Over ${body.over} is locked. The open over is ${openOver}.`,
          code: "prediction_locked",
          openOver,
        });
      }

      try {
        const prediction = await store.createPrediction({
          matchId: id,
          userId: user.id,
          cycle: match.cycle,
          innings: body.innings,
          over: body.over,
          bucket: body.bucket,
        });
        // Let other tabs/instances know the leaderboard may change soon; this
        // is cheap and keeps live clients in sync on lock state.
        hub.publish(id, { type: "leaderboard", matchId: id, entries: await store.leaderboard(id) });
        return reply.code(201).send({ prediction });
      } catch (error) {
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
    { preHandler: guards.requireAuth },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const query = request.query as { innings?: string };
      const match = await store.getMatch(id);
      if (!match) return reply.code(404).send({ error: "Match not found" });
      const innings =
        query.innings !== undefined && Number.isFinite(Number(query.innings))
          ? Number(query.innings)
          : match.current_innings;
      const predictions: Prediction[] = await store.getUserPredictions(
        id,
        request.user!.id,
        match.cycle,
        innings,
      );
      return { predictions, cycle: match.cycle, innings };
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

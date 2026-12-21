import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";

export function registerSimulateRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { store, simulator, guards } = ctx;

  /**
   * Admin-only: generate balls immediately. Handy for tests and demos; the
   * background simulator drives the match automatically in normal operation.
   */
  app.post(
    "/api/matches/:id/simulate",
    { preHandler: guards.requireAdmin },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as { count?: unknown };
      if (!(await store.getMatch(id))) return reply.code(404).send({ error: "Match not found" });

      const rawCount = body.count === undefined ? 1 : Number(body.count);
      if (!Number.isFinite(rawCount) || rawCount < 1 || rawCount > 600) {
        return reply.code(400).send({ error: "count must be an integer between 1 and 600" });
      }
      const result = await simulator.step(Math.floor(rawCount));
      return { generated: result.generated, balls: result.balls };
    },
  );
}

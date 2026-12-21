import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";

export function registerHealthRoute(app: FastifyInstance, _ctx: AppContext): void {
  app.get("/api/health", async () => ({ status: "ok" }));
}

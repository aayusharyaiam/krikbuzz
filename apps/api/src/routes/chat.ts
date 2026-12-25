import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";

const chatSchema = {
  body: {
    type: "object",
    required: ["text"],
    properties: {
      text: { type: "string" },
    },
  },
} as const;

export function registerChatRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { store, hub, guards, moderation, chatLimiter, config } = ctx;

  app.get("/api/matches/:id/chat", async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = request.query as { limit?: string };
    if (!(await store.getMatch(id))) return reply.code(404).send({ error: "Match not found" });
    const parsed = Number(query.limit ?? 60);
    const limit = Number.isFinite(parsed) ? Math.min(200, Math.max(1, Math.floor(parsed))) : 60;
    return { messages: await store.listChat(id, limit) };
  });

  app.post(
    "/api/matches/:id/chat",
    { onRequest: guards.requireAuth, schema: chatSchema },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { text: rawText } = request.body as { text: string };
      const user = request.user!;

      if (!(await store.getMatch(id))) return reply.code(404).send({ error: "Match not found" });

      const text = rawText.replace(/\s+/g, " ").trim();
      if (text.length === 0) {
        return reply.code(400).send({ error: "Message cannot be empty" });
      }
      if (text.length > 280) {
        return reply.code(400).send({ error: "Message must be 280 characters or fewer" });
      }

      // 5 messages per 10 seconds per fan per match.
      const limit = await chatLimiter.check(`${id}:${user.id}`);
      if (!limit.allowed) {
        reply.header("Retry-After", String(Math.max(1, Math.ceil(limit.retryAfterMs / 1000))));
        return reply.code(429).send({
          error: `You're sending messages too fast. Try again in ${Math.max(1, Math.ceil(limit.retryAfterMs / 1000))}s.`,
          code: "rate_limited",
          retryAfterMs: limit.retryAfterMs,
        });
      }

      // AI moderation runs before anything is stored or broadcast.
      const verdict = await moderation.check(text);
      if (verdict.blocked) {
        return reply.code(422).send({
          error: verdict.reason ?? "Message blocked by moderation",
          code: "moderation_blocked",
        });
      }

      const message = await store.insertChat({ matchId: id, userId: user.id, text });
      hub.publish(id, { type: "chat", matchId: id, message });
      reply.header("X-RateLimit-Limit", String(config.chat.maxMessages));
      reply.header("X-RateLimit-Remaining", String(limit.remaining));
      return reply.code(201).send({ message });
    },
  );
}

import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";

const askSchema = {
  body: {
    type: "object",
    required: ["question"],
    properties: {
      question: { type: "string" },
    },
  },
} as const;

export function registerAskRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { store, ask } = ctx;

  app.post("/api/matches/:id/ask", { schema: askSchema }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { question: rawQuestion } = request.body as { question: string };
    if (!(await store.getMatch(id))) return reply.code(404).send({ error: "Match not found" });
    const question = rawQuestion.trim();
    if (question.length === 0) {
      return reply.code(400).send({ error: "Question cannot be empty" });
    }
    if (question.length > 500) {
      return reply.code(400).send({ error: "Question must be 500 characters or fewer" });
    }
    // The service assembles every number from stored match data; the model can
    // only classify or rephrase, and its output is rejected if it adds numbers.
    return ask.ask(id, question);
  });
}

import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { isPushEndpoint } from "../push/push.js";

const subscribeSchema = {
  body: {
    type: "object",
    required: ["endpoint", "keys"],
    properties: {
      endpoint: { type: "string", maxLength: 2048 },
      keys: {
        type: "object",
        required: ["p256dh", "auth"],
        properties: {
          p256dh: { type: "string", pattern: "^[A-Za-z0-9_-]{80,100}=*$" },
          auth: { type: "string", pattern: "^[A-Za-z0-9_-]{16,32}=*$" },
        },
      },
    },
  },
} as const;

const unsubscribeSchema = {
  body: { type: "object", required: ["endpoint"], properties: { endpoint: { type: "string", maxLength: 2048 } } },
} as const;

/** Wicket alerts work without an account; the endpoint URL itself is the secret. */
export function registerPushRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { store, push } = ctx;

  app.get("/api/push/key", async () => ({ publicKey: push.publicKey }));

  app.post("/api/matches/:id/push/subscribe", { schema: subscribeSchema }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { endpoint, keys } = request.body as { endpoint: string; keys: { p256dh: string; auth: string } };
    if (!isPushEndpoint(endpoint)) return reply.code(400).send({ error: "Unsupported push service" });
    if (!(await store.getMatch(id))) return reply.code(404).send({ error: "Match not found" });
    await store.savePushSubscription(id, { endpoint, p256dh: keys.p256dh, auth: keys.auth });
    return reply.code(201).send({ subscribed: true });
  });

  app.post("/api/push/unsubscribe", { schema: unsubscribeSchema }, async (request) => {
    await store.deletePushSubscription((request.body as { endpoint: string }).endpoint);
    return { subscribed: false };
  });
}

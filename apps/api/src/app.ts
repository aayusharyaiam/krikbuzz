import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import { AskService } from "./ai/ask.js";
import { CommentaryService } from "./ai/commentary.js";
import { createLlm, type LlmClient } from "./ai/llm.js";
import { ModerationService } from "./ai/moderation.js";
import { SummaryService } from "./ai/summary.js";
import { createGuards } from "./auth/guards.js";
import { config } from "./config.js";
import type { AppContext } from "./context.js";
import { openDatabase, type Database } from "./db/database.js";
import { seedAdmin } from "./db/seed.js";
import { Store, UniqueViolationError } from "./db/store.js";
import { AppError } from "./errors.js";
import { Engine } from "./game/engine.js";
import { Simulator } from "./game/simulator.js";
import { PushService, type PushSender } from "./push/push.js";
import { createBus, RedisBus } from "./realtime/bus.js";
import { Hub } from "./realtime/hub.js";
import { RedisWindowLimiter, SlidingWindowLimiter } from "./realtime/rate-limit.js";
import { attachWebSocket, type WsHandle } from "./realtime/ws.js";
import { registerAskRoutes } from "./routes/ask.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerChatRoutes } from "./routes/chat.js";
import { registerHealthRoute } from "./routes/health.js";
import { registerMatchRoutes } from "./routes/matches.js";
import { registerPredictionRoutes } from "./routes/predictions.js";
import { registerPushRoutes } from "./routes/push.js";
import { registerSimulateRoutes } from "./routes/simulate.js";

export interface BuildAppOptions {
  /** Hosted Postgres URL (Neon). Takes precedence over the embedded PGlite path. */
  databaseUrl?: string;
  /** PGlite data directory (or ":memory:" for an ephemeral database). */
  dbPath?: string;
  /** An already open database, e.g. one shared by two instances in tests. */
  database?: Database;
  /** Replaces real Web Push delivery in tests. */
  pushSender?: PushSender;
  /** Start the background demo simulator (default: config.simulator). */
  simulator?: boolean;
  llm?: LlmClient;
  logger?: boolean;
  redisUrl?: string;
  /** Path to the built web app, or false to disable static serving. */
  webDist?: string | false;
  /** Override the seeded admin for isolated tests. */
  admin?: { email: string; password: string; name: string };
  jwtSecret?: string;
  ballIntervalMs?: number;
}

export interface BuiltApp {
  app: FastifyInstance;
  ctx: AppContext;
  ws: WsHandle;
  close(): Promise<void>;
}

export const DEMO_MATCH = {
  id: "demo",
  name: "India vs Australia · T20 Live",
  teamA: "India",
  teamB: "Australia",
  venue: "Wankhede Stadium, Mumbai",
  formatOvers: 20,
} as const;

export async function buildApp(options: BuildAppOptions = {}): Promise<BuiltApp> {
  const cfg = {
    ...config,
    jwtSecret: options.jwtSecret ?? config.jwtSecret,
    admin: options.admin ?? config.admin,
    ballIntervalMs: options.ballIntervalMs ?? config.ballIntervalMs,
  };

  const db =
    options.database ??
    (await openDatabase({
    databaseUrl: options.databaseUrl ?? cfg.databaseUrl,
    dataDir: options.dbPath ?? cfg.pglitePath,
    }));
  const store = new Store(db);
  if (!cfg.jwtSecret) {
    console.warn("[auth] JWT_SECRET is not set; using a random secret stored in the database.");
    cfg.jwtSecret = await store.getOrCreateMeta("jwt_secret", () => randomBytes(48).toString("base64url"));
  }
  await seedAdmin(store, cfg);
  await store.ensureMatch({
    id: DEMO_MATCH.id,
    name: DEMO_MATCH.name,
    teamA: DEMO_MATCH.teamA,
    teamB: DEMO_MATCH.teamB,
    venue: DEMO_MATCH.venue,
    formatOvers: DEMO_MATCH.formatOvers,
  });

  const bus = await createBus(options.redisUrl ?? cfg.redisUrl);
  const hub = new Hub(bus);
  const llm = options.llm ?? createLlm(cfg.llm);
  const commentary = new CommentaryService(store, hub, llm, cfg.llm.commentaryIntervalMs);
  const summaries = new SummaryService(store, hub, llm);
  const push = await PushService.create(store, cfg.pushContact, options.pushSender);
  const engine = new Engine(store, hub, commentary, summaries, push);
  const simulator = new Simulator(store, engine, cfg.ballIntervalMs, DEMO_MATCH.id);
  const moderation = new ModerationService(llm);
  const ask = new AskService(store, llm);
  const guards = createGuards(store, cfg.jwtSecret);
  const chatLimiter =
    bus instanceof RedisBus
      ? new RedisWindowLimiter(bus.pub, cfg.chat.maxMessages, cfg.chat.windowMs)
      : new SlidingWindowLimiter(cfg.chat.maxMessages, cfg.chat.windowMs);

  const ctx: AppContext = {
    config: cfg,
    store,
    hub,
    bus,
    llm,
    engine,
    simulator,
    commentary,
    summaries,
    moderation,
    ask,
    push,
    guards,
    chatLimiter,
  };

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 64 * 1024,
    trustProxy: true,
  });

  await app.register(cors, {
    origin: cfg.corsOrigin === "*" ? true : cfg.corsOrigin.split(",").map((origin) => origin.trim()),
    methods: ["GET", "POST", "OPTIONS", "HEAD"],
    allowedHeaders: ["Content-Type", "Authorization"],
  });

  // An empty body is fine for endpoints whose body is optional (/simulate).
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_request, body, done) => {
    if (body === "") return done(null, undefined);
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(new AppError(400, "Request body is not valid JSON"), undefined);
    }
  });

  app.decorateRequest("user", null);

  app.addHook("onSend", async (_request, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    return payload;
  });

  registerHealthRoute(app, ctx);
  registerAuthRoutes(app, ctx);
  registerMatchRoutes(app, ctx);
  registerPredictionRoutes(app, ctx);
  registerChatRoutes(app, ctx);
  registerAskRoutes(app, ctx);
  registerPushRoutes(app, ctx);
  registerSimulateRoutes(app, ctx);

  // Serve the built web client from the same origin when available.
  const webDist = options.webDist === false ? null : (options.webDist ?? cfg.webDist);
  const hasWeb = Boolean(webDist && fs.existsSync(path.join(webDist, "index.html")));
  if (hasWeb && webDist) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: "/",
      wildcard: false,
      cacheControl: false,
      setHeaders: (reply, filePath) => {
        // Hashed assets never change; everything else must be revalidated, or
        // fans would keep an old page and service worker after a deploy.
        const immutable = filePath.includes(`${path.sep}assets${path.sep}`);
        reply.header("Cache-Control", immutable ? "public, max-age=31536000, immutable" : "no-cache");
      },
    });
  }

  app.setNotFoundHandler((request, reply) => {
    if (
      hasWeb &&
      (request.method === "GET" || request.method === "HEAD") &&
      !request.url.startsWith("/api") &&
      !request.url.startsWith("/ws")
    ) {
      return reply.type("text/html").sendFile("index.html");
    }
    return reply.code(404).send({ error: "Not found" });
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) {
      return reply
        .code(error.statusCode)
        .send({ error: error.message, ...(error.code ? { code: error.code } : {}) });
    }
    if (error instanceof UniqueViolationError) {
      return reply.code(409).send({ error: error.message });
    }
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      const message = error instanceof Error ? error.message : "Bad request";
      return reply.code(statusCode).send({ error: message });
    }
    console.error("[api] unhandled error", error);
    return reply.code(500).send({ error: "Internal server error" });
  });

  const ws = attachWebSocket(app.server, store, hub);

  if (options.simulator ?? cfg.simulator) {
    simulator.start();
  }

  app.addHook("onClose", async () => {
    await simulator.stop();
    commentary.stop();
    summaries.stop();
    await ws.close();
    await bus.close();
    await store.close();
  });

  return {
    app,
    ctx,
    ws,
    close: () => app.close(),
  };
}

import fs from "node:fs";
import path from "node:path";

/** apps/api — works from both src/ (tsx) and dist/ (bundled). */
const packageRoot = path.resolve(import.meta.dirname, "..");

// Load apps/api/.env when present, without adding a dotenv dependency.
for (const candidate of [path.join(packageRoot, ".env"), path.join(packageRoot, "../../.env")]) {
  try {
    if (fs.existsSync(candidate)) {
      process.loadEnvFile(candidate);
      break;
    }
  } catch {
    // A malformed .env should not stop the server; defaults still apply.
  }
}

const num = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const bool = (value: string | undefined, fallback: boolean): boolean => {
  if (value === undefined || value === "") return fallback;
  return !["off", "false", "0", "no"].includes(value.toLowerCase());
};

/** Well-known development credentials must never protect a public deployment. */
const production = process.env.NODE_ENV === "production";

export const config = {
  env: process.env.NODE_ENV ?? "development",
  port: num(process.env.PORT, 4000),
  host: process.env.HOST ?? "0.0.0.0",
  /** Hosted Postgres connection string (Neon in production). Empty uses embedded PGlite. */
  databaseUrl: process.env.DATABASE_URL?.trim() ?? "",
  /** Embedded PGlite data directory used when DATABASE_URL is not set. ":memory:" for ephemeral. */
  pglitePath: process.env.PGLITE_PATH?.trim() || path.join(packageRoot, "data", "pglite"),
  /** Empty in production when unset: the app then creates one and stores it in the database. */
  jwtSecret: process.env.JWT_SECRET?.trim() || (production ? "" : "krikbuzz-dev-secret-change-me"),
  jwtTtlSeconds: num(process.env.JWT_TTL_SECONDS, 60 * 60 * 24 * 7),
  admin: {
    email: (process.env.ADMIN_EMAIL ?? "admin@krikbuzz.dev").trim().toLowerCase(),
    password: process.env.ADMIN_PASSWORD?.trim() || (production ? "" : "admin12345"),
    name: process.env.ADMIN_NAME ?? "Match Admin",
  },
  simulator: bool(process.env.SIMULATOR, true),
  ballIntervalMs: Math.max(500, num(process.env.BALL_INTERVAL_MS, 2000)),
  /** Contact address sent to push services, as the Web Push spec asks. */
  pushContact: process.env.PUSH_CONTACT?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || "https://example.com",
  redisUrl: process.env.REDIS_URL?.trim() ?? "",
  corsOrigin: process.env.CORS_ORIGIN ?? "*",
  webDist: process.env.WEB_DIST?.trim() || path.resolve(packageRoot, "../web/dist"),
  llm: {
    provider: process.env.LLM_PROVIDER?.trim().toLowerCase() ?? "",
    providers: process.env.LLM_PROVIDERS?.trim().toLowerCase() ?? "",
    model: process.env.LLM_MODEL?.trim() ?? "",
    models: {
      groq: process.env.GROQ_MODEL?.trim() ?? "",
      gemini: process.env.GEMINI_MODEL?.trim() ?? "",
      openrouter: process.env.OPENROUTER_MODEL?.trim() ?? "",
      openai: process.env.OPENAI_MODEL?.trim() ?? "",
    },
    timeoutMs: num(process.env.LLM_TIMEOUT_MS, 12_000),
    cooldownMs: Math.max(1000, num(process.env.LLM_COOLDOWN_MS, 60_000)),
    /**
     * Pause between per-ball commentary calls. Each call covers every ball
     * bowled since the last one, and none are made while nobody is watching.
     */
    commentaryIntervalMs: Math.max(0, num(process.env.LLM_COMMENTARY_INTERVAL_MS, 10_000)),
    groqKey: process.env.GROQ_API_KEY?.trim() ?? "",
    openrouterKey: process.env.OPENROUTER_API_KEY?.trim() ?? "",
    geminiKey: process.env.GEMINI_API_KEY?.trim() ?? "",
    openaiKey: process.env.OPENAI_API_KEY?.trim() ?? "",
    openaiBaseUrl: process.env.OPENAI_BASE_URL?.trim() ?? "",
  },
  chat: {
    maxMessages: 5,
    windowMs: 10_000,
  },
  demoMatchId: "demo",
} as const;

export type AppConfig = typeof config;

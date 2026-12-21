# AGENTS.md — Krikbuzz Live

Notes for AI coding agents working in this repository.

## Project shape

- pnpm monorepo: `packages/shared` (domain types + cricket rules), `apps/api` (Fastify REST + `ws` hub + always-live simulator + AI services), `apps/web` (React 19 + Vite PWA).
- Storage is PostgreSQL-dialect: `pg` Pool when `DATABASE_URL` is set (Neon in production), embedded `@electric-sql/pglite` otherwise (`PGLITE_PATH`, `:memory:` in tests). Schema is created automatically on boot in `apps/api/src/db/database.ts`.
- Tests run against in-memory PGlite. `pnpm -r typecheck`, `pnpm -r test`, `pnpm build` must pass before committing.

## Commands

- `pnpm install` — install workspace dependencies.
- `pnpm dev` — API on `:4000` and Vite web on `:5173` (proxies `/api` and `/ws`).
- `pnpm build && pnpm start` — production build; API serves `apps/web/dist` on `:4000`.
- `pnpm -r typecheck`, `pnpm -r test`, `pnpm build`.
- `BASE_URL=http://localhost:4000 pnpm smoke` — end-to-end contract/auth/predictions/chat/ask/WS smoke test. `pnpm smoke:50` — 50 concurrent WS fans, one live ball, under 1 s.
- Admin for `/simulate`: `admin@krikbuzz.dev` / `admin12345` (override with `ADMIN_EMAIL`/`ADMIN_PASSWORD`).

## Conventions

- Never commit `.env`; only `.env.example` is tracked. Copy Neon `DATABASE_URL` into `.env` locally.
- Ball ordering is the monotonic `seq` per match. Reconnect replay is race-free because `apps/api/src/realtime/ws.ts` registers a socket with the hub before reading the backlog and buffers live events in `LiveClient.pending` until replay finishes.
- The ball commit + WebSocket broadcast is the hot path; AI commentary, moderation and summaries must never block it. Innings cycle resets keep `balls` history and keep `seq` increasing.
- AI output is grounded in stored facts. `apps/api/src/ai/ask.ts` builds a typed fact sheet; `numbersAreGrounded` rejects any LLM answer whose numbers are not in the facts and falls back to deterministic templates. Unanswerable questions return a refusal without digits.
- Prediction rules: open over only (`currentOver` when 0 legal balls bowled in it, else `currentOver + 1`), one per user per over/innings/cycle, exact bucket = 10 pts, adjacent = 3 pts.
- Chat: 5 messages / 10 s per user, AI moderation blocks with HTTP 422 and `code: "moderation_blocked"`.
- Do not change the exact grounded template Q&A wording: API tests assert it.
- Before every commit, update `README.md` via the `docs-writer` subagent so documentation matches the change.

## Memory & context workflow

### Graphify (codebase knowledge graph)

The graph is committed in `graphify-out/` (`graph.json`, `GRAPH_REPORT.md`, `graph.html`, `manifest.json`). **Use the graph before grepping** for architecture questions, callers/callees, or "how does X connect to Y" questions.

```bash
graphify query "How does a ball flow from the simulator to WebSocket fans?"
graphify explain "Hub"
graphify path "Simulator" "Store"
graphify update .                      # incremental re-extract after code changes (no API key)
graphify cluster-only . --no-label     # refresh report/html/clusters without an LLM
```

Open `graphify-out/graph.html` in a browser for the interactive visualization. God nodes: `Store`, `buildApp()`, `Ball`, `AppContext`, `MatchState`, `Hub`, `MatchSocket`, `LlmClient`, `Simulator`, `InningsSummary`.

### Headroom (context/memory management)

Headroom (`headroom-ai` 0.46.0, installed via `uv tool install --python 3.13 headroom-ai`) stores durable project memories and can compress LLM context.

- Seed file (tracked): `memory/krikbuzz-memories.json` — architecture, realtime, AI grounding, commands, deployment blockers, graphify notes.
- Project store (gitignored): `.headroom/memory.db`. Global store: `~/.headroom/memory.db`.
- Import/refresh memories:

```bash
headroom memory import memory/krikbuzz-memories.json --force --db-path .headroom/memory.db
headroom memory import memory/krikbuzz-memories.json --force   # global
headroom memory list --db-path .headroom/memory.db
headroom memory stats
```

- Optional: `headroom mcp` (MCP server for retrieve/compress) and `headroom proxy` (OpenAI/Anthropic-compatible optimization proxy, default `127.0.0.1:8787`). These are not required to run or test Krikbuzz.

When you learn a durable project fact (a deployment constraint, a command, an architectural decision), update `memory/krikbuzz-memories.json` and re-import it; refresh the graph with `graphify update .`.

## Deployment notes / known blockers

- Neon project `royal-band-29244294` (`krikbuzz`, `aws-us-east-1`, PG 17) is provisioned; `DATABASE_URL` lives in local gitignored `.env`.
- Vercel CLI is logged out in this environment, and the API is a long-lived Fastify + WebSocket server with an in-process simulator, so it cannot run on Vercel serverless unchanged. Vercel can host only the built static web (`apps/web/dist`); deploy the API on a persistent host (Fly.io/Render/Railway/ECS) with Neon and optional Redis (`REDIS_URL`) for multi-instance fan-out.
- Redis pub/sub scaling (`apps/api/src/realtime/bus.ts`) is implemented but untested here (no `redis-server`). LLM providers are implemented but untested live (no keys; template mode is verified).
- In this sandbox the system resolver did not resolve Neon hostnames; DoH resolved them and a `pg` query to Neon succeeded with a `NODE_OPTIONS` DNS preload. Do not add DNS hacks to app code for normal deployments.

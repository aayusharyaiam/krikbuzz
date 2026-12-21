
<!-- shared-ai-workflow -->
Read and follow the shared user workflow in `/home/aayusharya/Working-ly/agent-workflow/POLICY.md` before project work. It governs project location, cheap setup/README workers, Graphify/Headroom and commit/push behaviour. Preserve the project-specific instructions below.
<!-- /shared-ai-workflow -->

# AGENTS.md — Krikbuzz Live

Notes for AI coding agents working in this repository.

## Project shape

- pnpm monorepo: `packages/shared` (domain types + cricket rules), `apps/api` (Fastify REST + `ws` hub + always-live simulator + AI services), `apps/web` (React 19 + Vite PWA).
- Storage is PostgreSQL-dialect: `pg` Pool when `DATABASE_URL` is set (Neon or Supabase in production), embedded `@electric-sql/pglite` otherwise (`PGLITE_PATH`, `:memory:` in tests). Schema is created automatically on boot in `apps/api/src/db/database.ts`.
- Tests run against in-memory PGlite. `pnpm -r typecheck`, `pnpm -r test`, `pnpm build` must pass before committing.

## Commands

- `pnpm install` — install workspace dependencies.
- `pnpm dev` — API on `:4000` and Vite web on `:5173` (proxies `/api` and `/ws`).
- `pnpm build && pnpm start` — production build; API serves `apps/web/dist` on `:4000`.
- `pnpm -r typecheck`, `pnpm -r test`, `pnpm build`.
- `BASE_URL=http://localhost:4000 pnpm smoke` — end-to-end contract/auth/predictions/chat/ask/WS smoke test. `pnpm smoke:50` — 50 concurrent WS fans, one live ball, under 1 s. `APP_URL=https://host pnpm keepalive` — probe `<APP_URL>/api/health` (HTTP 200 + `{"status":"ok"}`; exits 1 on failure).
- GitHub Actions: `.github/workflows/ci.yml` runs typecheck, tests, build, production-server smoke and fan-out on pushes/PRs; `.github/workflows/keepalive.yml` pings every 10 minutes and skips cleanly until the `APP_URL` repository variable is set.
- Admin for `/simulate`: `admin@krikbuzz.dev` / `admin12345` (override with `ADMIN_EMAIL`/`ADMIN_PASSWORD`).

## Conventions

- Git authorship: every commit must be authored and committed as Aayush Arya `<aayush10738@gmail.com>` (global git identity) with no `Co-authored-by` or other co-author trailers. Do not set a repo-local bot/project identity such as `Krikbuzz Dev`.
- Never commit `.env`; only `.env.example` is tracked. Copy Neon `DATABASE_URL` into `.env` locally.
- Ball ordering is the monotonic `seq` per match. Reconnect replay is race-free because `apps/api/src/realtime/ws.ts` registers a socket with the hub before reading the backlog and buffers live events in `LiveClient.pending` until replay finishes.
- The ball commit + WebSocket broadcast is the hot path; AI commentary, moderation and summaries must never block it. Innings cycle resets keep `balls` history and keep `seq` increasing.
- AI output is grounded in stored facts. `apps/api/src/ai/ask.ts` builds a typed fact sheet; `numbersAreGrounded` rejects any LLM answer whose numbers are not in the facts and falls back to deterministic templates. Unanswerable and out-of-scope questions (other seasons/tournaments, predictions, chit-chat) return a refusal without digits. LLM providers (Groq, Gemini, OpenRouter, OpenAI) fail over in `LLM_PROVIDERS` order with per-provider cooldowns; background commentary/summaries are rationed by `LLM_BACKGROUND_INTERVAL_MS` (default 120000 ms), while interactive Ask and chat moderation are never rationed. All routes stay functional on grounded templates when every provider is unavailable.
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

- Seed file (tracked): `memory/krikbuzz-memories.json` — architecture, realtime, AI grounding, commands, deployment notes, hosting, UI, graphify notes.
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

- Neon project `royal-band-29244294` (`krikbuzz`, `aws-us-east-1`, PG 17) is provisioned; `DATABASE_URL` plus live `GROQ_API_KEY` and `GEMINI_API_KEY` live in local gitignored `.env`. Never commit that file.
- Free hosting is prepared for Render: `render.yaml` (free web service, `oregon`, `master`, build `corepack enable && pnpm install --frozen-lockfile --prod=false && pnpm build`, start `node apps/api/dist/index.js`, health check `/api/health`, `autoDeployTrigger: checksPass`), `.github/workflows/ci.yml` (CI gate: typecheck, tests, build, production smoke, 50-fan fan-out), `scripts/keepalive.mjs`, `.github/workflows/keepalive.yml` (cron `*/10 * * * *`, repo variable `APP_URL`, skips with a notice until set) and `HOSTING.md` (setup, CI/CD, free-tier math, troubleshooting, deploy verification). No public live URL has been deployed yet.
- 24/7 free-tier caveat: Render Free sleeps after 15 min without traffic and allows 750 instance hours/month; keeping one service awake uses nearly all of it. Neon Free allows ~100 CU-hours/month compute, which a never-sleeping simulator exceeds mid-month, so `HOSTING.md` recommends Supabase Free (PostgreSQL URL via `DATABASE_URL`) for true round-the-clock free hosting; ball retention bounds storage.
- Vercel CLI is logged out in this environment, and the API is a long-lived Fastify + WebSocket server with an in-process simulator, so it cannot run on Vercel serverless unchanged.
- Redis pub/sub scaling (`apps/api/src/realtime/bus.ts`) is implemented but still untested here (no `redis-server`). Live AI was verified Dec 2026 against Groq `openai/gpt-oss-20b` + Gemini `gemini-3.5-flash-lite` including failover and grounded templates.
- In this sandbox the system resolver did not resolve Neon hostnames; DoH resolved them and a `pg` query to Neon succeeded with a `NODE_OPTIONS` DNS preload. Do not add DNS hacks to app code for normal deployments.

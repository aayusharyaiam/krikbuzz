# Krikbuzz Live

Krikbuzz Live is a real-time cricket match centre built as a full-stack coding-challenge deliverable. A deterministic in-process simulator keeps one always-live demo match (`match id = demo`) moving: it emits a ball, streams it to connected fans, plays two innings, and starts a new cycle after a short pause while ball sequence numbers keep increasing. The API provides a JSON REST surface and a WebSocket feed with race-free reconnect replay; fans and an admin use JWT auth with roles enforced on the server. Fans predict upcoming overs and follow a live leaderboard, chat in a rate-limited AI-moderated room, receive grounded one-line commentary on every ball, ask fact-checked questions about the match, and get AI innings summaries when an innings ends. The client is a mobile-first React PWA with an offline scorecard saved on the device.

No API key is required. With no LLM provider configured, every AI feature uses deterministic, grounded templates. Optional Groq, OpenRouter, Gemini, and OpenAI-compatible providers can classify or rephrase output, but a numeric grounding guard rejects any answer that introduces numbers not present in stored match data.

## Contents

- [Features and requirement mapping](#features-and-requirement-mapping)
- [Quick start](#quick-start)
- [Environment variables](#environment-variables)
- [Architecture](#architecture) · [detailed design in ARCHITECTURE.md](./ARCHITECTURE.md)
- [Database](#database)
- [API reference](#api-reference)
- [WebSocket protocol](#websocket-protocol)
- [AI design](#ai-design)
- [Testing, verification, and scripts](#testing-verification-and-scripts)
- [Development workflow](#development-workflow)
- [Deployment status and plan](#deployment-status-and-plan)
- [Memory and context tooling](#memory-and-context-tooling)
- [Engineering walkthrough answers](#engineering-walkthrough-answers)
- [Known limitations and notes](#known-limitations-and-notes)
- [License and credits](#license-and-credits)

## Features and requirement mapping

| Requirement | What is implemented |
| --- | --- |
| M1 — Auth and roles | `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`. Signup is always assigned `fan` on the server; only the boot-seeded admin account has `admin`. Bearer JWT tokens are re-verified against the user row on every request, so role changes take effect immediately. Admin-only `/simulate` returns 403 for a fan. |
| M2 — Ball sequencing and scoreboard | The engine applies one delivery per transaction: a monotonic per-match `seq`, the ball row, innings totals, over/innings/match transitions, and prediction scoring commit together. A row lock (`SELECT ... FOR UPDATE`) serialises deliveries across instances. Overs count legal balls only; wides and no-balls add extras without consuming a ball. Score fields carry runs, wickets, overs, legal balls, and run rate. |
| M3 — Realtime fan-out and reconnect | A WebSocket hub fans each committed ball out in under 1 second in local verification. Missing balls are replayed by `seq` from the database using `since`; the socket registers with the hub before the async backlog read and buffers live events until replay completes, so there are no gaps or out-of-order deliveries. Heartbeat pings run every 30 s; slow consumers are disconnected with code 1013. |
| M4 — Over predictions | One prediction per fan per over per innings per cycle. The upcoming over stays open until its first legal ball, then locks; a request for a non-open over returns 409 `prediction_locked`. Buckets are `0-5`, `6-10`, and `11+`, scored over the over's total runs (including extras): 10 points for the exact bucket, 3 for an adjacent bucket, 0 otherwise. A live leaderboard ranks by points, then exact hits, then earliest prediction. |
| M5 — Chat | `5` messages per `10` seconds per fan per match via an in-process sliding-window limiter (429 `rate_limited` with `Retry-After`). Messages are moderated before being stored or broadcast; blocked messages return 422 `moderation_blocked`. |
| M6 — Commentary and Q&A | One short commentary line is generated per ball after the ball is already persisted and on the wire; generation is queued, bounded, and falls back to a grounded template. "Ask the match" classifies the question into a supported intent, builds a typed fact sheet from stored data, and refuses out-of-scope questions without inventing numbers. |
| M7 — UI and accessibility | Responsive mobile-first tabs for Live, Predict, Chat, Ask AI, Table, and Scorecard, with skeleton loading, empty states, retry/error states, and an offline banner. WAI-ARIA tabs with roving tabindex (arrow/Home/End keys), skip link, labelled regions, focusable scrollable tables, `aria-live` ball/chat/answer announcements, and keyboard-friendly forms. |
| G1 — Redis pub/sub bus | `REDIS_URL` enables an `ioredis`-backed pub/sub bus for cross-instance WebSocket fan-out, with local delivery first and graceful degradation to in-process fan-out if Redis is unreachable. Implemented but not runtime-tested here because no `redis-server` is available. |
| G2 — Innings summaries | At the end of each innings, a summary with three highlights is generated off the hot path from stored batting, bowling, over, and boundary facts, persisted, and broadcast. Cycle resets keep ball history, keep `seq` increasing, and the demo loops. |

Bonus features present in the tree:

- **Wicket notifications** — opt-in browser notifications, requested on demand and remembered in `localStorage` (`krikbuzz.notify.v1`).
- **PWA offline shell** — `manifest.webmanifest`, an app-shell service worker (`public/sw.js`, registered in production builds), and a `localStorage` scorecard snapshot (`krikbuzz.scorecard.v1.<matchId>`) used when the server cannot be reached.
- **Voice input** — optional Web Speech API speech recognition in the Ask panel (`SpeechRecognition` / `webkitSpeechRecognition`) plus "Read aloud" via `speechSynthesis`, both progressive enhancements.
- **Optional LLMs with deterministic fallback** — see [AI design](#ai-design).

## Quick start

Prerequisites: Node.js `>= 22.5` and pnpm `12.x` (the repo declares `pnpm@12.28.0`). This is a pnpm workspace with three packages.

```bash
pnpm install
cp .env.example .env        # optional; every setting has a safe default
pnpm dev                    # API on :4000, web on :5173 (Vite proxies /api and /ws)
```

For a production-style run, the API also serves the built web client from `apps/web/dist`:

```bash
pnpm build && pnpm start     # single origin at http://localhost:4000
```

Useful URLs in development:

| Service | URL |
| --- | --- |
| API and health check | <http://localhost:4000/api/health> |
| WebSocket | `ws://localhost:4000/ws?matchId=demo&since=0` |
| Web client (Vite) | <http://localhost:5173> |

Storage is zero-config by default. With `DATABASE_URL` empty, the API uses embedded PGlite at `PGLITE_PATH` (default `apps/api/data/pglite`, gitignored); set `PGLITE_PATH=:memory:` for an ephemeral database. Setting `DATABASE_URL` switches the API to hosted Postgres (`pg` Pool), which is how Neon is used in production.

The admin account is created on boot if missing:

```text
admin@krikbuzz.dev / admin12345
```

Override it with `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `ADMIN_NAME`. Change `JWT_SECRET` in any shared deployment. The `.env` file is gitignored; only `.env.example` is tracked. Config is loaded from `apps/api/.env` if present, otherwise from the repository-root `.env`.

## Environment variables

All values are optional and parsed in `apps/api/src/config.ts`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | HTTP/WS listen port. |
| `HOST` | `0.0.0.0` | Listen address. |
| `DATABASE_URL` | empty | Hosted Postgres connection string (Neon). When set, takes precedence over PGlite. |
| `PGLITE_PATH` | `apps/api/data/pglite` | Embedded PGlite data directory used when `DATABASE_URL` is empty; `:memory:` is ephemeral. |
| `JWT_SECRET` | `krikbuzz-dev-secret-change-me` in code (`.env.example` suggests `dev-only-change-me-please`) | HMAC secret for bearer tokens. |
| `JWT_TTL_SECONDS` | `604800` (7 days) | Token lifetime. |
| `ADMIN_EMAIL` | `admin@krikbuzz.dev` | Seeded admin email. |
| `ADMIN_PASSWORD` | `admin12345` | Seeded admin password. |
| `ADMIN_NAME` | `Match Admin` | Seeded admin display name. |
| `SIMULATOR` | `on` | Start the background demo simulator; set to `off`, `false`, `0`, or `no` to disable. |
| `BALL_INTERVAL_MS` | `2000` | Interval between simulated balls; clamped to a minimum of 500 ms. |
| `REDIS_URL` | empty | Optional Redis pub/sub URL for multi-instance WebSocket fan-out. |
| `LLM_PROVIDER` | empty | `groq`, `openrouter`, `gemini`, or `openai` for an OpenAI-compatible endpoint (for example Mistral); `.env.example` includes free-tier examples. With no key, template mode is used. |
| `GROQ_API_KEY` | empty | Groq API key. |
| `OPENROUTER_API_KEY` | empty | OpenRouter API key. |
| `GEMINI_API_KEY` | empty | Gemini API key. |
| `LLM_MODEL` | empty | Model override; defaults are `openai/gpt-oss-20b` (Groq), `google/gemma-4-31b-it:free` (OpenRouter), `gemini-3.5-flash-lite` (Gemini), and `gpt-4o-mini` (OpenAI-compatible). |
| `LLM_TIMEOUT_MS` | `4500` | Per-request LLM timeout (config only; not listed in `.env.example`). |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` | empty | API key and base URL for an OpenAI-compatible endpoint with `LLM_PROVIDER=openai` (for example Mistral); documented in `.env.example`. |
| `CORS_ORIGIN` | `*` | Allowed CORS origin, or a comma-separated list. |
| `WEB_DIST` | `apps/web/dist` | Directory of the built web client served by the API. |

The Vite dev proxy target is controlled separately by `API_URL` in `apps/web/vite.config.ts` (default `http://localhost:4000`). In production the built client calls the same origin, so no frontend API URL is required.

## Architecture

For component-level diagrams, the delivery hot path, consistency guarantees, and the scaling roadmap, see [ARCHITECTURE.md](./ARCHITECTURE.md).

```text
krikbuzz/
├── package.json, pnpm-workspace.yaml, tsconfig.base.json
├── packages/shared/          domain types, prediction buckets, cricket rules
├── apps/api/
│   ├── src/app.ts            Fastify assembly, CORS, static web, error handler
│   ├── src/config.ts         env parsing and defaults
│   ├── src/index.ts          process entry point and graceful shutdown
│   ├── src/routes/*.ts       REST endpoints under /api
│   ├── src/game/             Engine, Simulator, persisted sim state, demo squads
│   ├── src/db/               pg/PGlite database, Store (AsyncLocalStorage tx), seed
│   ├── src/realtime/         Hub, MemoryBus/RedisBus, /ws upgrade, rate limiter
│   ├── src/ai/               commentary, ask, moderation, summary, llm
│   └── test/                 Vitest suites (in-memory PGlite)
├── apps/web/
│   ├── src/                  React 19 app: components, pages, hooks, auth, lib
│   └── public/               manifest.webmanifest, sw.js, icon.svg
├── scripts/                  tracked smoke.mjs and fanout-50.mjs
├── graphify-out/             tracked graph.json, GRAPH_REPORT.md, graph.html, manifest.json (cache gitignored)
├── memory/                   tracked Headroom memory seed (krikbuzz-memories.json)
└── AGENTS.md                 repo-root agent workflow companion document
```

**HTTP request path.** A route parses and validates input, a guard resolves the bearer token and re-reads the user from the database (`requireAuth` / `requireAdmin`), then the route calls `Store`. `Store.transaction()` uses `AsyncLocalStorage` so nested store calls join the active transaction without threading a client through every method. Writes that change the score run inside `Engine.applyDelivery`, which locks the match row, commits, and only then publishes events.

**Persistence.** `PgDatabase` uses a `pg` Pool (`max: 8`) and explicit `BEGIN`/`COMMIT`/`ROLLBACK` against Neon. `PGliteDatabase` is single-connection, so all queries and transactions are serialised through a promise queue to keep transactions isolated. The same PostgreSQL-dialect DDL runs on both.

**Ball hot path.** The simulator's in-process mutex serialises timer ticks and admin `step()` calls. For each ball, the engine locks the match row, allocates `maxSeq + 1`, writes the ball with its post-ball score, updates the innings and match progress, scores the completed over, and commits. The hub then broadcasts `{ type: "ball", ... }`, followed by prediction results and leaderboard events when applicable. Commentary and innings summaries run asynchronously after the commit and never delay the feed.

**WebSocket path.** The `/ws` upgrade performs an async match lookup, then registers the client with the hub *before* reading the backlog. It sends `hello` with the latest state and sequence, replays balls from `since` in batches of 100 (yielding between batches), and buffers live events in `LiveClient.pending` until `markReady()` flushes them. The client deduplicates by `seq`, drops `seq <= lastSeq`, and reconnects immediately on a detected sequence gap.

## Database

Schema is created automatically at boot in `apps/api/src/db/database.ts` with `CREATE TABLE IF NOT EXISTS`.

| Table | Purpose |
| --- | --- |
| `users` | Fan/admin accounts, password hashes, roles, created timestamps. |
| `matches` | Match metadata, live status, current innings/over, cycle, result, and persisted simulator state. |
| `innings` | Per-match, per-cycle innings totals, target, and status. |
| `balls` | One row per delivery keyed by `(match_id, seq)`, with score snapshot, extras, wicket info, and commentary text/status. Indexed by innings/over and batter. |
| `predictions` | One row per fan/over/innings/cycle with bucket, points, and scored flag; uniqueness enforces one prediction per fan per over. |
| `chat_messages` | Moderated messages with a monotonic `seq` per match. |
| `innings_summaries` | Generated summaries with JSON highlights, scoped by cycle and innings. |
| `meta` | Generic key/value metadata. |

The hosted database is a provisioned Neon project (`royal-band-29244294`, database `krikbuzz`, AWS `us-east-1`, PostgreSQL 17). Its connection string exists only in the local gitignored `.env`; it is deliberately not reproduced here. Local development and the test suite use PGlite (`PGLITE_PATH`, or in-memory), so no database server is needed.

The original scaffold used Node's built-in `node:sqlite` `DatabaseSync`. The current persistence layer was migrated to a PostgreSQL dialect so the same `Store` code runs against embedded PGlite locally and Neon in production; no SQLite code remains in the tree.

## API reference

Base URL: `http://localhost:4000`. All bodies and responses are JSON. Protected endpoints require `Authorization: Bearer <token>`. Unknown routes return 404 `{ "error": "Not found" }`.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/health` | none | Liveness probe: `{ "status": "ok" }`. |
| POST | `/api/auth/signup` | none | Create a fan: `{ name, email, password }` → `201 { token, user }`. |
| POST | `/api/auth/login` | none | `{ email, password }` → `200 { token, user }`. |
| GET | `/api/auth/me` | Bearer | → `200 { user }` from the database. |
| GET | `/api/matches` | none | → `{ matches: MatchState[] }`. |
| GET | `/api/matches/:id` | none | → `{ match: MatchState }` or 404. |
| GET | `/api/matches/:id/state` | optional Bearer | Snapshot: `state`, `recentBalls`, `leaderboard`, `chat`, `summaries`, `myPredictions`, `scorecard`, `serverTime`. `?ballLimit=` clamps 1–200 (default 40). |
| GET | `/api/matches/:id/balls?since=<seq>` | none | Balls after `since`, ordered by `seq`; → `{ balls, latestSeq }`. `?limit=` clamps 1–5000. |
| GET | `/api/matches/:id/summaries` | none | All innings summaries: `{ summaries }`. |
| POST | `/api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` → `201 { prediction }`. |
| GET | `/api/matches/:id/predictions/me` | Bearer | → `{ predictions, cycle, innings }`; optional `?innings=`. |
| GET | `/api/matches/:id/leaderboard` | none | → `{ leaderboard, entries }` (both names mirror the same array). |
| GET | `/api/matches/:id/chat` | none | → `{ messages }`; `?limit=` clamps 1–200 (default 60). |
| POST | `/api/matches/:id/chat` | Bearer | `{ text }` → `201 { message }`. |
| POST | `/api/matches/:id/ask` | none | `{ question }` → `{ answer, intent, grounded }`. |
| POST | `/api/matches/:id/simulate` | admin Bearer | `{ count }` (1–600, default 1) → `{ generated, balls }`. |

Example requests:

```bash
curl -s http://localhost:4000/api/health

TOKEN=$(curl -s -X POST http://localhost:4000/api/auth/signup \
  -H 'content-type: application/json' \
  -d '{"name":"Smoke Fan","email":"fan@example.com","password":"fan-password-123"}' \
  | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).token')

curl -s http://localhost:4000/api/matches/demo/state -H "authorization: Bearer $TOKEN"

curl -s -X POST http://localhost:4000/api/matches/demo/predictions \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"innings":1,"over":1,"bucket":"6-10"}'

curl -s -X POST http://localhost:4000/api/matches/demo/chat \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"text":"What a shot!"}'

curl -s -X POST http://localhost:4000/api/matches/demo/ask \
  -H 'content-type: application/json' -d '{"question":"What is the score?"}'
```

Prediction and chat rules enforced by the API:

- The open over is the current over when zero legal balls have been bowled in it, otherwise the next over. Predictions lock the instant the target over starts. Submitting any other over returns `409` with `code: "prediction_locked"` and an `openOver` hint; a duplicate returns `409` with `code: "prediction_exists"`.
- Buckets are `0-5`, `6-10`, and `11+`. Actual over runs are the sum of `total_runs` for that over (extras included). Exact bucket scores 10, adjacent bucket scores 3.
- Chat text is whitespace-normalised, at most 280 characters; the 5-per-10-seconds limit returns `429` with `code: "rate_limited"`. A moderation block returns `422` with `code: "moderation_blocked"` and nothing is stored or broadcast.
- `/simulate` requires the `admin` role; a fan receives `403`. `count` must be an integer from 1 to 600.

Error responses follow `{ "error": string, "code"?: string, ... }`. Common codes are `prediction_locked`, `prediction_exists`, `rate_limited`, and `moderation_blocked`; validation errors return 400, unauthenticated 401, forbidden 403, missing resources 404, and unexpected failures 500.

## WebSocket protocol

Connect to:

```text
/ws?matchId=<id>&since=<lastSeq>
```

`since` also accepts the alias `lastSeq`; both default to 0. A missing `matchId` rejects the upgrade with HTTP 400, an unknown match with 404, and an unexpected lookup failure with 500. The upgrade is answered only after the asynchronous match lookup completes.

Event messages are JSON objects with a `type` discriminator:

| `type` | Payload | Source |
| --- | --- | --- |
| `hello` | `{ type, matchId, seq, state }` | Sent first on connect; `seq` is the latest server sequence, not a replay cursor. |
| `ball` | Full `Ball` object plus `type`, including `seq` and the post-ball `score` | Engine, immediately after commit. |
| `commentary` | `{ type, matchId, seq, text }` | Asynchronous commentary service. |
| `chat` | `{ type, matchId, message }` | Chat route after moderation and storage. |
| `leaderboard` | `{ type, matchId, entries }` | Prediction route and engine after scoring. |
| `prediction_result` | `{ type, matchId, innings, over, runs, bucket, results[] }` | Engine when an over is scored. |
| `innings_summary` | `{ type, matchId, summary }` | Asynchronous summary service. |
| `match_state` | `{ type, matchId, state }` | Engine on innings/match transitions. |
| `match_reset` | `{ type, matchId, cycle, state }` | Engine when the demo loop starts a new cycle. |

A ball frame always has the form `{ "type": "ball", "seq": <n>, ... }`. Illustrative shape (values vary):

```json
{
  "type": "ball",
  "seq": 137,
  "matchId": "demo",
  "cycle": 1,
  "innings": 1,
  "over": 12,
  "ballInOver": 3,
  "legal": true,
  "batter": "Virat Kohli",
  "bowler": "Mitchell Starc",
  "runs": 4,
  "extras": 0,
  "extraType": null,
  "totalRuns": 4,
  "wicket": false,
  "wicketType": null,
  "dismissed": null,
  "score": { "runs": 96, "wickets": 2, "overs": "11.3", "legalBalls": 69, "runRate": 8 },
  "commentary": null,
  "createdAt": "2026-12-21T11:00:00.000Z"
}
```

Reconnect recipe for clients:

1. Persist the highest contiguous ball `seq` received.
2. Reconnect with `/ws?matchId=demo&since=<thatSeq>`.
3. Ignore replayed or live frames with `seq <= lastSeq`; advance `lastSeq` on new balls only.
4. Do not advance `lastSeq` from `hello` — the backlog follows it. If a ball arrives with `seq > lastSeq + 1`, reconnect immediately so the missing range is replayed.
5. On reconnect, also refresh non-replayed data (chat, leaderboard, predictions) via `GET /api/matches/:id/state`.

The server sends a ping every 30 s and terminates a socket that misses a pong. A socket whose send buffer exceeds 512 KB is closed with code 1013 so a stalled fan cannot grow server memory; it reconnects using its last sequence.

## AI design

**Providers.** `LLM_PROVIDER` selects `groq`, `openrouter`, `gemini`, or `openai` for any OpenAI-compatible endpoint (for example Mistral with `OPENAI_BASE_URL`). Current free-tier default models are `openai/gpt-oss-20b` (Groq), `google/gemma-4-31b-it:free` (OpenRouter), and `gemini-3.5-flash-lite` (Gemini); `openai` defaults to `gpt-4o-mini`. Override any of them with `LLM_MODEL`. Without a key, `createLlm()` returns a disabled client and all features use deterministic templates. Provider calls are bounded by `LLM_TIMEOUT_MS`.

Free-tier quotas are small next to a ball every 2 s (about 43,200 balls/day). `.env.example` recommends Groq (30 requests/min, 1,000 requests/day, no card) and Gemini (free tier with per-model limits in AI Studio). Calls that are rate-limited or fail fall back to deterministic grounded templates, so the app keeps working; live provider calls were not tested in this environment.

**Commentary.** One line per ball, generated after the ball has been committed and broadcast. The queue allows concurrency 2 and at most 40 pending items; when the model is behind, a template line is emitted instead. Model text is accepted only if it is one line, within length limits, and every number appears in the ball facts; otherwise `templateCommentary()` produces a grounded one-liner. The text is persisted on the ball and published as a `commentary` event.

**Ask the match.** The route builds a typed fact sheet from the database: innings and match state, score and run rates, target and required rate, top scorer, best bowler, over scores, last wicket, boundaries, striker, leaderboard leader, latest summary, and per-player batting/bowling figures. Questions are classified into intents (`score`, `top_scorer`, `wickets`, `run_rate`, `required_rate`, `last_over`, `last_wicket`, `boundaries`, `best_bowler`, `player_batting`, `player_bowling`, `leaderboard`, `result`, `target`, `striker`, `overs`, `summary`, `unknown`). Template answers format only stored numbers. When an LLM is enabled it may classify previously unknown questions or rephrase an already-verified answer; `numbersAreGrounded()` checks every numeric token in the output against the fact sheet and falls back to the template on mismatch. Out-of-scope, predictive, weather, and unknown-player questions return a refusal with no digits.

**Moderation.** A fast heuristic checks abuse, harassment, hate speech, threats, and insults with basic leetspeak normalisation; an optional LLM adds a `SAFE`/`ABUSE` classification. Moderation only classifies and never transforms chat text, and a model failure allows the message rather than blocking chat entirely.

**Innings summaries.** At innings end, the summary service reads stored batting/bowling cards, over scores, and boundaries, writes at most two sentences plus three highlights, optionally rephrases under the same numeric guard, persists the result, and publishes an `innings_summary` event. Generation is scheduled off the hot path and is idempotent per cycle/innings.

## Testing, verification, and scripts

```bash
pnpm -r typecheck    # TypeScript across all packages
pnpm -r test         # Vitest across all packages
pnpm build           # tsup API bundle + Vite web build
```

Verified results on disk: typecheck and build pass; all **81 tests pass** — shared 11, API 49 against in-memory PGlite, web 21.

```bash
# End-to-end contract check against a running server
BASE_URL=http://localhost:4000 pnpm smoke

# 50 concurrent WebSocket fans must receive one live ball in under 1 s
pnpm smoke:50
```

Both verification scripts are tracked in `scripts/`. `scripts/smoke.mjs` exercises health, match listing, signup/login/me, seeded admin login, fan 403 on `/simulate`, WebSocket replay and live ball fan-out (under 1 s), ball and state endpoints, prediction acceptance/duplicate/lock, leaderboard, chat storage/history/moderation, grounded Ask answers and refusal, and the commentary line on a new ball. In the final local run against the built API serving `apps/web/dist` on PGlite, it passed **28/28 checks**. `scripts/fanout-50.mjs` connects fans with `since=<latestSeq>`, simulates one ball, and reports min/avg/max latency and spread; the final run passed **50/50 fans** receiving that ball within 1000 ms (min 8 ms, avg 9 ms, max 9 ms, spread 1 ms).

Browser verification was performed with Playwright at desktop 1280x900 and mobile 390x844: scoreboard and tabs rendered, live WebSocket feed updated, no horizontal overflow, signup → chat → Ask flow worked, and no console errors were observed.

## Development workflow

- Run `pnpm -r typecheck`, `pnpm -r test`, and `pnpm build` before every commit.
- Update `README.md` via the `docs-writer` agent before each commit so documentation matches the change.
- Never commit `.env`; only `.env.example` is tracked. Keep local Neon credentials in the gitignored file.
- After code changes, refresh the graph with `graphify update .` and regenerate the report/HTML with `graphify cluster-only . --no-label`; when durable project facts change, update `memory/krikbuzz-memories.json` and re-import it into Headroom.

## Deployment status and plan

Current state:

- The source is a public GitHub repository at <https://github.com/aayusharyaiam/krikbuzz>, created and pushed with `gh repo create krikbuzz --public`. This is the repository URL, not a hosted application URL.
- Neon project `royal-band-29244294` (`krikbuzz`, `aws-us-east-1`, PostgreSQL 17) is provisioned. `DATABASE_URL` lives only in the local gitignored `.env`.
- Vercel CLI is not authenticated here (`vercel whoami` reports "Logged out"). More importantly, the API is a long-lived Fastify + `ws` server with an in-process simulator, so it is not compatible with Vercel serverless functions as-is. Vercel could host only the built static frontend (`apps/web/dist`) while the API runs elsewhere; that split would require adding explicit frontend API/WS URL configuration, which does not exist today. A live deployment therefore still requires either `vercel login` for the static frontend or a persistent API host backed by Neon.

Recommended topology: deploy the API — which already serves the built web client — on a persistent container/VM host with WebSocket support and sticky sessions (for example Fly.io, Render, Railway, or ECS), backed by Neon. Enable `REDIS_URL` when running more than one instance for cross-instance fan-out. Alternatively, deploy the web bundle to Vercel and point it at an API hosted separately. Keep the simulator single-leader in any multi-instance setup.

Concrete next steps:

1. Push further changes to the public repository at <https://github.com/aayusharyaiam/krikbuzz>.
2. Either `vercel login` and deploy `apps/web/dist` for a frontend-only host, or deploy the API bundle on a persistent host that serves the web build.
3. Set `DATABASE_URL`, `JWT_SECRET`, and admin credentials on the API host; enable `REDIS_URL` if scaling out.
4. Run `BASE_URL=<deployed-url> pnpm smoke` and `pnpm smoke:50` against the deployment.

No public live URL has been deployed yet.

## Memory and context tooling

**Graphify** (`graphify` / `graphify-mcp`, version 0.9.128) is installed and its graph is committed in `graphify-out/` (tracked: `graph.json`, `GRAPH_REPORT.md`, `graph.html`, `manifest.json`; the cache directory is gitignored): 699 nodes, 1668 edges, 33 communities, 95% extracted and 5% inferred. Use the graph before grepping for architecture questions. Open `graphify-out/graph.html` for the interactive view, or read `GRAPH_REPORT.md`; god nodes include `Store`, `buildApp()`, `Ball`, `AppContext`, `MatchState`, `Hub`, `MatchSocket`, `LlmClient`, `Simulator`, and `InningsSummary`.

```bash
graphify query "How does a ball flow from the simulator to WebSocket fans?"
graphify explain "Hub"
graphify path "Simulator" "Store"
graphify update .                      # incremental; docs/config-only edits report no topology changes
graphify cluster-only . --no-label     # regenerate report/HTML without an LLM
```

**Headroom** (`headroom-ai` 0.46.0, installed with `uv tool install --python 3.13 headroom-ai`, binary `headroom`) stores durable project memories. Six memories are seeded in the tracked `memory/krikbuzz-memories.json` and imported into the gitignored `.headroom/memory.db` as well as `~/.headroom/memory.db`; `headroom memory stats` reports 6 USER-scope memories.

```bash
headroom memory import memory/krikbuzz-memories.json --force --db-path .headroom/memory.db
headroom memory import memory/krikbuzz-memories.json --force
headroom memory list --db-path .headroom/memory.db
headroom memory stats
```

`headroom proxy` (context compression proxy) and `headroom mcp` (retrieve/compress MCP server) are available but are not wired into the application runtime. `AGENTS.md` is the repo-root companion agent workflow document tracked in this commit: it covers graph-first navigation, Headroom memory import/refresh commands, repository conventions, and deployment blockers.

## Engineering walkthrough answers

**A fan reconnects after missing balls — how do they catch up?**

The client reconnects to `/ws?matchId=demo&since=<lastSeq>`. On the server, the socket is registered with the hub *before* the async backlog read, so nothing published in the meantime is lost. The server sends `hello` with the latest state and sequence, reads `listBallsSince(matchId, since)`, and replays those balls in `seq` order in batches of 100. Live events arriving during replay are queued in `LiveClient.pending` (bounded at 10,000 messages) and flushed by `markReady()` after the backlog, so replay and live traffic never interleave out of order. A ball committed during the replay window can appear in both the backlog and the queued live stream; the client dedupes by `seq`, never advances its cursor from `hello`, and immediately reconnects on a sequence gap. Chat, leaderboard, and predictions are not replayed over the socket, so the client refreshes them from `/state` on reconnect. The result is gap-free, in-order delivery to application state.

**How do we stop the AI from inventing stats?**

Grounding by construction. "Ask the match" builds a typed fact sheet from stored data only (scorecard, innings, over scores, batting and bowling cards, last wicket, boundaries, leaderboard, summaries). The route is intent-classified, and template answers only format numbers that are already in those facts. When an LLM is enabled, it can classify or rephrase but cannot add facts: `numbersAreGrounded()` extracts every numeric token from the model output and rejects it unless each number appears in the fact sheet, falling back to the verified template on mismatch, error, or refusal wording. Unanswerable or out-of-scope questions return a refusal containing no digits. Commentary and summaries use only persisted ball and innings facts under the same guard, and moderation is classification only.

**What breaks first at 100,000 concurrent fans?**

The first ceilings are structural, not algorithmic:

- A single Node process event loop, a single in-memory hub, and per-socket send queues; `bufferedAmount` memory/backpressure is bounded by disconnecting slow clients, but 100k sockets still need a gateway fleet.
- The Postgres connection pool (`pg` max 8) and one transaction per ball with `FOR UPDATE` plus a synchronous commit before broadcast; Neon pooled connections and commit latency become the throughput ceiling.
- A single in-process simulator protected by a mutex. It is not horizontally scalable: running it on several instances without leader election would generate duplicate balls. The Redis bus relays messages across instances but does not solve per-instance socket fan-out or simulator duplication.
- Naive reconnects with `since=0` replaying full history, plus unbatched database reads, chat/prediction write load, an in-process sliding-window rate limiter, and HTTP/JWT connection limits.

Mitigations, in order: (1) separate WebSocket gateway fleet behind sticky L4 load balancing, using the existing Redis pub/sub bus (G1) for cross-instance message relay; (2) move the simulator to one leader/worker/job guarded by an advisory lock; (3) cache the hot match snapshot and leaderboard instead of querying per connection; (4) batch or stream per-ball events and fan out via Redis/NATS cluster or streams; (5) keep per-socket queues bounded and drop stalled consumers as today; (6) scale API instances horizontally with PgBouncer/Neon pooling; (7) serve the static web build from a CDN; (8) add connection limits and replay pagination. Watch p99 fan-out latency, event-loop lag, open WebSocket count, database pool wait time, and pub/sub lag.

## Known limitations and notes

- The Redis pub/sub path (G1) is implemented but was not runtime-tested here: no `redis-server` is available.
- No LLM API keys are configured, so deterministic template mode is the verified path. Provider adapters exist but were not live-tested.
- PGlite is single-connection and serialises operations through a queue, which makes the API test suite slower than a pooled database run; it keeps tests self-contained.
- Vercel deployment is blocked by missing login credentials and by the API's long-lived WebSocket/simulator design; no public live deployment exists yet even though the source repository is public on GitHub.
- In this sandbox the system resolver could not resolve the Neon hostname directly. DNS-over-HTTPS resolved the address and a `pg` query to Neon succeeded with a `NODE_OPTIONS` DNS preload; no DNS workaround is included in application code and normal deployments should not need one.
- The application is a coding-challenge demo, not production hardened: the chat rate limiter is in-process, secrets are development defaults unless overridden, and horizontal scaling requires the topology described above.

## License and credits

No license file is currently included in this coding-challenge deliverable. The stack uses Fastify 5, `ws`, PGlite or `pg`, React 19, Vite 7, and TypeScript 5.9, with an optional `ioredis` dependency for Redis pub/sub. Player and squad names used by the simulator are illustrative demo data, not real statistics or personal data.

# Krikbuzz Live

Krikbuzz Live is a real-time cricket match centre built as a full-stack coding-challenge deliverable. A deterministic in-process simulator keeps one always-live demo match (`match id = demo`) moving: it emits a ball, streams it to connected fans, plays two innings, and starts a new cycle after a short pause while ball sequence numbers keep increasing. The API provides a JSON REST surface and a WebSocket feed with race-free reconnect replay; fans and an admin use JWT auth with roles enforced on the server. Fans predict upcoming overs and follow a live leaderboard, chat in a rate-limited AI-moderated room, receive grounded one-line commentary on every ball, ask fact-checked questions about the match, and get AI innings summaries when an innings ends. The client is a mobile-first React PWA with an offline scorecard saved on the device.

Without an LLM provider configured, every AI feature uses deterministic, grounded text. With Groq, Gemini, OpenRouter or an OpenAI-compatible provider configured, a model writes the commentary, judges chat and rewords answers, and every line it writes is checked against the stored data before a fan sees it.

## Contents

- [Features and requirement mapping](#features-and-requirement-mapping)
- [Quick start](#quick-start)
- [Environment variables](#environment-variables)
- [Architecture](#architecture)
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

For component diagrams, hosting setup, free-tier trade-offs, and troubleshooting, see [ARCHITECTURE.md](./ARCHITECTURE.md) and [HOSTING.md](./HOSTING.md).

## Features and requirement mapping

| Requirement | What is implemented |
| --- | --- |
| M1 — Auth and roles | `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`. Signup always creates a `fan`; only the seeded account is `admin`. Tokens are re-checked against the user row on every request, before the body is read. Passwords use async scrypt, so logins never stall ball delivery. Failed logins are limited per address (10 in five minutes) and per account (50), which holds even if the address is spoofed. `/simulate` returns 403 for a fan. |
| M2 — Ball sequencing and scoreboard | One transaction per delivery stores the `seq`, ball, innings totals, over/innings/match transitions, prediction scoring and the next batters and bowler. A row lock serialises deliveries across instances. Overs count legal balls only. The simulator bowls every 2 s at a fixed rate, straight through innings breaks and into the next match, so there is never a gap over 3 s. |
| M3 — Realtime fan-out and reconnect | A fan registers with the hub first, then gets every ball after `since` from the database, then live balls. The server sends each ball exactly once and in order. If a live ball ever skips ahead, it fills the hole from the database. |
| M4 — Over predictions | One prediction per fan per over, enforced by a unique constraint. An over locks on its first delivery, including a wide or no-ball. The check and the save share a lock with the ball transaction, so a late prediction cannot slip in. The first over of the chase opens during the last over of the first innings, and the next match's first over once this one is ending. 10 points for the right bucket, 3 for the one next to it, with a live leaderboard. |
| M5 — Chat | 5 messages per 10 seconds per fan (429 with `Retry-After`), shared across instances when Redis is on. Messages are moderated before they are stored or sent; abuse returns 422. English, Hindi and Hinglish word lists see through common disguises, then a model judges the rest. If no model answers, a stricter list takes its place. |
| M6 — Commentary and Q&A | Every ball gets a grounded line at once, then a model-written line a few seconds later (marked **AI** in the feed). Ask the match computes answers from stored data, and refuses careers, forecasts, the toss, fielding and anything else we do not store. |
| M7 — UI and accessibility | A light, dense scores page (dark when the device is) in the style cricket fans know: score and players at the crease first, then tabs for Commentary, Scorecard, Predict, Chat, Ask and Leaderboard, with key stats beside them on wide screens. Commentary is broken up by over summaries, and only fours, sixes and wickets are emphasised. Loading, empty, error and offline states; no sideways scroll down to 320 px; arrow-key tabs, skip link, labelled regions, live announcements and visible focus. |
| G1 — Two instances with Redis | `REDIS_URL` relays every event between instances. A database lease lets exactly one instance bowl; another takes over if it dies. Tested with two production processes on real Postgres and Valkey. |
| G2 — Innings summaries | When an innings ends, a summary and three highlights are built from the stored cards, reworded by a model line by line under the same checks, saved and broadcast. The last match's summaries stay readable after the demo restarts. |

Bonus features present in the tree:

- **Push notifications for wickets** — Web Push through the service worker, so alerts arrive even with the page closed. Keys are generated once and stored in the database. Push is enabled only in production builds, and the API accepts subscription endpoints only from FCM (`fcm.googleapis.com`), Mozilla, Windows (WNS) and Apple push hosts. Browsers without push fall back to in-page alerts.
- **PWA with an offline scorecard** — the app bundle is cached on the first visit (service worker in `apps/web/public/sw.js`), and the full batting and bowling cards are saved on the device after every ball (`localStorage`, `apps/web/src/lib/storage.ts`). The page goes live again by itself when the network returns.
- **Voice input** — optional Web Speech API recognition in the Ask panel and “Read aloud” via `speechSynthesis`, both progressive enhancements.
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

Storage is zero-config by default. With `DATABASE_URL` empty, the API uses embedded PGlite at `PGLITE_PATH` (default `apps/api/data/pglite`, gitignored); set `PGLITE_PATH=:memory:` for an ephemeral database. Setting `DATABASE_URL` switches the API to hosted Postgres through a `pg` pool.

The admin account is created on boot if missing:

```text
admin@krikbuzz.dev / admin12345   (development only)
```

Override it with `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `ADMIN_NAME`. With `NODE_ENV=production` there is no default password: without `ADMIN_PASSWORD` no admin is created, and changing it updates the stored password on the next start. Without `JWT_SECRET`, production generates one and keeps it in the database. The `.env` file is gitignored; only `.env.example` is tracked. Config is loaded from `apps/api/.env` if present, otherwise from the repository-root `.env`.

## Environment variables

All values are optional and parsed in `apps/api/src/config.ts`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | HTTP/WS listen port. |
| `HOST` | `0.0.0.0` | Listen address. |
| `DATABASE_URL` | empty | Hosted Postgres connection string. When set, takes precedence over PGlite. |
| `PGLITE_PATH` | `apps/api/data/pglite` | Embedded PGlite data directory used when `DATABASE_URL` is empty; `:memory:` is ephemeral. |
| `JWT_SECRET` | a fixed development value; generated and stored in production | HMAC secret for bearer tokens. |
| `JWT_TTL_SECONDS` | `604800` (7 days) | Token lifetime. |
| `ADMIN_EMAIL` | `admin@krikbuzz.dev` | Seeded admin email. |
| `ADMIN_PASSWORD` | `admin12345` in development; none in production | Admin password, applied on every start. |
| `ADMIN_NAME` | `Match Admin` | Seeded admin display name. |
| `SIMULATOR` | `on` | Start the background demo simulator; set to `off`, `false`, `0`, or `no` to disable. |
| `BALL_INTERVAL_MS` | `2000` | Interval between simulated balls; clamped to a minimum of 500 ms. |
| `REDIS_URL` | empty | Optional Redis pub/sub URL for multi-instance WebSocket fan-out. |
| `LLM_PROVIDER` | empty | Preferred provider: `groq`, `gemini`, `openrouter`, or `openai` for an OpenAI-compatible endpoint. Other configured providers can be used as fallbacks. |
| `LLM_PROVIDERS` | empty | Explicit comma-separated provider order and subset, such as `groq,gemini`. |
| `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` | empty | Provider API keys. |
| `LLM_MODEL` | empty | Model override for the first configured provider. |
| `GROQ_MODEL`, `GEMINI_MODEL`, `OPENROUTER_MODEL`, `OPENAI_MODEL` | empty | Per-provider model overrides. |
| `LLM_TIMEOUT_MS` | `12000` | Per-request LLM timeout. |
| `LLM_COOLDOWN_MS` | `60000` | Default cooldown after provider failures without a retry hint. |
| `LLM_COMMENTARY_INTERVAL_MS` | `10000` | Pause between commentary calls. Each call covers every ball since the last one (up to 8). None are made while nobody is watching. |
| `PUSH_CONTACT` | `RENDER_EXTERNAL_URL` when set, otherwise `https://example.com` | `https:` or `mailto:` contact sent to push services. Set it to a real contact in any public deployment. |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` | empty | API key and base URL for an OpenAI-compatible endpoint (for example Mistral). |
| `CORS_ORIGIN` | `*` | Allowed CORS origin, or a comma-separated list. |
| `WEB_DIST` | `apps/web/dist` | Directory of the built web client served by the API. |

The Vite dev proxy target is controlled separately by `API_URL` in `apps/web/vite.config.ts` (default `http://localhost:4000`). In production the built client calls the same origin, so no frontend API URL is required.

## Architecture

For component-level diagrams, the delivery hot path, consistency guarantees, and scaling roadmap, see [ARCHITECTURE.md](./ARCHITECTURE.md).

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
│   ├── src/push/             Web Push for wickets
│   ├── src/realtime/         Hub, MemoryBus/RedisBus, /ws upgrade, rate limiter
│   ├── src/ai/               commentary, ask, moderation, summary, llm
│   └── test/                 Vitest suites (in-memory PGlite)
├── apps/web/
│   ├── src/                  React 19 app: components, pages, hooks, auth, lib
│   └── public/               manifest.webmanifest, sw.js, icon.svg, icon-192.png, icon-512.png
├── scripts/                  smoke.mjs, fanout-50.mjs, live-check.mjs, keepalive.mjs
├── graphify-out/             tracked graph.json, GRAPH_REPORT.md, graph.html, manifest.json
├── memory/                   tracked Headroom memory seed
└── HOSTING.md                Render Blueprint deployment and free-tier guide
```

**HTTP request path.** A route parses and validates input, a guard resolves the bearer token and re-reads the user from the database (`requireAuth` / `requireAdmin`), then the route calls `Store`. `Store.transaction()` uses `AsyncLocalStorage` so nested store calls join the active transaction without threading a client through every method. Writes that change the score run inside `Engine.applyDelivery`, which locks the match row, commits, and only then publishes events.

**Persistence.** `PgDatabase` uses a `pg` pool (`max: 8`) and explicit `BEGIN`/`COMMIT`/`ROLLBACK` against hosted Postgres. `PGliteDatabase` is single-connection, so all queries and transactions are serialised through a promise queue to keep transactions isolated. The same PostgreSQL-dialect DDL runs on both.

**Ball hot path.** Only the instance holding the simulator lease bowls. For each ball, the engine locks the match row, updates the innings and match progress, scores the completed over with one SQL statement (`Store.scoreOver`, which includes the ball's own runs), saves the simulator's next batters and bowler, and only then allocates `maxSeq + 1` and writes the ball with its post-ball score, so the ball is the last write before the commit. The hub then broadcasts `{ type: "ball", ... }`, followed by prediction results and leaderboard events when applicable. Commentary and innings summaries run asynchronously after the commit and never delay the feed. Ball history is pruned to the latest twelve matches when a new one starts; the retained history preserves increasing sequence numbers.

**WebSocket path.** The `/ws` upgrade performs an async match lookup, then registers the client with the hub before reading the backlog. It sends `hello` with the latest state and sequence, replays balls from `since` in batches of 200 (yielding between batches), and buffers live events in `LiveClient.pending` until the replay finishes, then flushes them. The client deduplicates by `seq`, drops `seq <= lastSeq`, and reconnects immediately on a detected sequence gap.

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
| `push_subscriptions` | Web Push endpoints and keys per match, removed when the push service reports them gone (404/410). |
| `leases` | Time-bound lease naming the instance that bowls the demo simulator; another instance takes over when it expires. |
| `meta` | Generic key/value metadata, including the generated VAPID key pair and, in production, the JWT secret. |

Ball rows older than the latest twelve matches are pruned during cycle rollover. Users, predictions, chat messages, and innings summaries are retained.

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
| GET | `/api/push/key` | none | → `{ publicKey }`, the VAPID public key the browser subscribes with. |
| POST | `/api/matches/:id/push/subscribe` | none | `{ endpoint, keys: { p256dh, auth } }` → `201 { subscribed: true }`. `400` for an unsupported push service, `404` for an unknown match. |
| POST | `/api/push/unsubscribe` | none | `{ endpoint }` → `{ subscribed: false }`. |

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

- The open over is the current over when no delivery has been bowled in it yet (a wide or no-ball counts), otherwise the next over. Predictions lock the instant the target over starts. Submitting any other over returns `409` with `code: "prediction_locked"` and an `openOver` hint; a duplicate returns `409` with `code: "prediction_exists"`.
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

**Providers.** `LLM_PROVIDER` sets the preferred provider; `LLM_PROVIDERS` can set an explicit order and subset. Supported providers are Groq, Gemini, OpenRouter, and OpenAI-compatible endpoints (for example Mistral with `OPENAI_BASE_URL`). Default models are `openai/gpt-oss-20b` (Groq), `gemini-3.5-flash-lite` (Gemini), `google/gemma-4-31b-it:free` (OpenRouter), and `gpt-4o-mini` (OpenAI-compatible). Per-provider `*_MODEL` settings override the defaults; the single `LLM_MODEL` override applies to the first configured provider only, so it cannot break a fallback provider's model.

When multiple keys are configured, the providers are tried in order. A failing or rate-limited provider is put in cooldown, using provider retry hints where available, and later providers are tried. If no provider succeeds, callers use grounded templates.

Free tiers are small (Groq can be 10 requests a minute), so calls are spent carefully. Commentary covers several balls per call, runs only while someone is watching, and stays off the primary provider when there is a second one. That leaves the primary for moderation, Ask and summaries. Ask rewords at most four answers a minute and otherwise returns the computed answer as is. Model-assisted intent classification is capped at five calls a minute, and the route allows model work for 10 requests a minute per client IP; beyond that the rules-based answer is returned.

**Ask the match.** Questions about things we do not store (careers, other matches, forecasts, the toss, fielding, weather, other sports) are refused before any matching or model call. The rest map to an intent by rules, scoped to the innings, team or player named, or by a model for phrasings the rules miss, Hinglish included. The answer is computed from the database. A model may then reword it, and `isFaithfulRephrase()` accepts the result only if it has the same numbers in the same order, no new names or spelled-out quantities, players in the same order, and no flipped negation. Otherwise the fan gets the computed answer. The guard lives in `apps/api/src/ai/grounding.ts`.

**Commentary.** After a ball is stored and broadcast it gets a deterministic line, so none is ever blank. A model then writes a better one from that ball's fields only. `commentaryIsGrounded()` rejects a line that contradicts the ball (a "six" that was a four, "caught" when nobody was out), uses a number or name not on the ball, or invents detail we do not record, such as field positions. `commentarySource` on each ball says which kind is showing.

**Moderation.** Word lists in English, Hindi and Hinglish run first, after undoing look-alike characters, spacing, masking and stretched letters. A model then judges the rest as `SAFE` or `ABUSE`, with the message marked as untrusted data. If no model answers within 3 s, a stricter list decides.

**Innings summaries.** The summary and three highlights are computed from the stored cards, then sent to the model in one call. Each returned line is checked separately, and a line that fails the faithfulness check keeps its computed wording. Generation runs off the hot path and once per innings.

## Testing, verification, and scripts

```bash
pnpm -r typecheck    # TypeScript across all packages
pnpm -r test         # Vitest across all packages
pnpm build           # tsup API bundle + Vite web build
```

The API suite includes `requirements.test.ts`, which pins the rules in the brief that are easy to get subtly wrong, and `scorecard-parity.test.ts`, which plays a whole match and checks the client's ball-by-ball scorecard against the server's. `redis.test.ts` needs a Redis server: set `REDIS_TEST_URL` (CI does), otherwise it is skipped.

The GitHub Actions CI workflow runs on pushes and pull requests targeting `master`, and supports manual dispatch. It installs from the lockfile, runs typecheck, tests and build, then starts the production server with in-memory PGlite and template mode (no LLM keys). It checks the health endpoint and built web routes, runs the contract smoke script, the 50-fan WebSocket fan-out script and the live-check script. Render is configured to deploy `master` only after CI checks pass. Pull requests do not deploy.

```bash
# End-to-end contract check against a running server
BASE_URL=http://localhost:4000 pnpm smoke

# 50 concurrent WebSocket fans must receive one live ball in under 1 s
pnpm smoke:50

# What the evaluation measures, against any URL and without an admin login
BASE_URL=http://localhost:4000 pnpm check:live

# Health probe for a hosted instance
APP_URL=https://your-service.onrender.com pnpm keepalive
```

`pnpm check:live` watches a running server the way the evaluation does, with no admin login: 50 fans, every ball to every fan within 1 s, no gap over 3 s, and ten fans who drop off and must miss nothing. Point `BASE_URL` at the live link. The smoke script covers the REST contract, and the keep-alive script probes `/api/health`.

Results on 25 December 2026, with two production processes sharing real Postgres 18 and Valkey 9: 100 fans received every ball exactly once, the slowest 7 ms after it was created, with 2.0 s between balls. When the bowling instance was killed outright, the other took over within 6 s. In Chrome at 390 px, live updates, signup, prediction, chat, moderation, Ask, scorecard, keyboard tabs, reconnect and offline-after-one-visit all passed. The same 13 checks passed again after the scores-page redesign.

Live Groq and Gemini calls were checked for commentary, Ask (English, Hinglish and an injection attempt) and moderation. The service worker's push display was checked by delivering a message through DevTools. Delivery through a browser vendor's push service has not been confirmed end to end.

## Development workflow

- Run `pnpm -r typecheck`, `pnpm -r test`, and `pnpm build` before every commit.
- Update `README.md` before each commit so documentation matches the change.
- GitHub Actions CI checks pushes and pull requests targeting `master`; Render auto-deploys `master` after CI passes.
- Never commit `.env`; only `.env.example` is tracked.
- After code changes, refresh the graph with `graphify update .` and regenerate the report/HTML with `graphify cluster-only . --no-label`; when durable project facts change, update `memory/krikbuzz-memories.json` and re-import it into Headroom.

## Deployment status and plan

The source is the public GitHub repository at <https://github.com/aayusharyaiam/krikbuzz>. A free single-origin Render deployment is prepared: `render.yaml` defines the web service with `autoDeployTrigger: checksPass`, `.github/workflows/ci.yml` verifies pushes and pull requests, `scripts/keepalive.mjs` probes health, and `.github/workflows/keepalive.yml` runs every 10 minutes using the repository variable `APP_URL` and logs a notice without failing until that variable is set. Setup and provider limits are covered in [HOSTING.md](./HOSTING.md).

The live site is <https://krikbuzz-live-1spu.onrender.com>. Render Free sleeps after 15 minutes without inbound traffic and allows 750 instance hours per workspace each month; the scheduled keep-alive uses nearly all of that allowance if the service stays awake all month. Neon Free provides 1 GB storage but about 100 CU-hours monthly, so a continuously active simulator exceeds that compute allowance partway through the month. [HOSTING.md](./HOSTING.md) recommends Supabase Free for a round-the-clock free demo, or intermittent use with Neon. The service is single-instance; multi-instance fan-out requires Redis and a single simulator leader.

The API is a long-lived Fastify and WebSocket process with an in-process simulator, so it cannot run unchanged on Vercel serverless functions. Vercel CLI is logged out in this environment.

## Memory and context tooling

**Graphify** (`graphify` / `graphify-mcp`, version 0.9.128) is installed and its graph is committed in `graphify-out/` (tracked: `graph.json`, `GRAPH_REPORT.md`, `graph.html`, `manifest.json`; the cache directory is gitignored): 950 nodes, 2229 edges, 43 communities. Use the graph before grepping for architecture questions. Open `graphify-out/graph.html` for the interactive view, or read `GRAPH_REPORT.md`; god nodes include `Store`, `buildApp()`, `Ball`, `AppContext`, `MatchState`, `Hub`, `MatchSocket`, `LlmClient`, `Simulator`, and `InningsSummary`.

```bash
graphify query "How does a ball flow from the simulator to WebSocket fans?"
graphify explain "Hub"
graphify path "Simulator" "Store"
graphify update .                      # incremental; docs/config-only edits report no topology changes
graphify cluster-only . --no-label     # regenerate report/HTML without an LLM
```

**Headroom** (`headroom-ai` 0.46.0, installed with `uv tool install --python 3.13 headroom-ai`, binary `headroom`) stores durable project memories. Eight memories are seeded in the tracked `memory/krikbuzz-memories.json` and imported into the gitignored `.headroom/memory.db` and global store.

```bash
headroom memory import memory/krikbuzz-memories.json --force --db-path .headroom/memory.db
headroom memory import memory/krikbuzz-memories.json --force
headroom memory list --db-path .headroom/memory.db
headroom memory stats
```

`headroom proxy` (context compression proxy) and `headroom mcp` (retrieve/compress MCP server) are available but are not wired into the application runtime. `AGENTS.md` is the repo-root companion agent workflow document.

## Engineering walkthrough answers

**A fan reconnects after missing balls — how do they catch up?**

The client reconnects to `/ws?matchId=demo&since=<lastSeq>`. The server registers the socket with the hub first, so anything published from then on is queued. It then reads balls after that seq from the database in batches of 200 and sends them in order, and finally flushes the queue, skipping balls the replay already covered. The server tracks the last seq it sent to each fan, so each ball goes out once and in order. If a live ball ever arrives with a gap before it, the server goes back to the database and fills it. The client keeps the same check as a second line of defence. Chat, leaderboard and predictions are refreshed from `/state`.

**How do we stop the AI from inventing stats?**

The model never supplies facts. Ask refuses what we do not store, computes the answer in code, and lets a model change only the wording. We compare the two: same numbers in the same order, no new names, no swapped players, no spelled-out quantities, no flipped negation. Checking only that a number exists somewhere in the data is not enough, because it would let one player's 45 be given to another. Commentary sees a single ball's fields, and is rejected if it contradicts them. Anything rejected falls back to text written by code.

**What breaks first at 100,000 concurrent fans?**

The first ceilings are structural:

- A single Node process event loop, in-memory hub, and per-socket send queues. Slow consumers are disconnected when buffers exceed the limit, but 100,000 sockets still require a gateway fleet.
- The Postgres connection pool (`pg` max 8) and one transaction per ball with `FOR UPDATE` plus synchronous commit before broadcast.
- One simulator, held by a database lease. It is not a throughput limit, but a hard crash costs a few seconds without balls until the lease expires.
- Everyone reconnecting at once after a network blip, each replaying from the database. This is likely the first thing to hurt, before steady fan-out does.

Mitigations: a WebSocket gateway fleet on the Redis bus; the last few hundred balls in memory or Redis so reconnects skip Postgres; the match snapshot and leaderboard cached for a second; static files on a CDN; leaderboard updates sent as a top ten. Watch p99 fan-out latency, event-loop lag, open sockets, database pool wait and pub/sub lag.

## Known limitations and notes

- Web Push has not been confirmed through a real browser vendor's service; see the results above.
- Web Push endpoints are restricted to FCM, Mozilla, WNS and Apple hosts, and push is off outside production builds. Subscriptions are per match and are not checked for a signed-in user, because the endpoint URL itself is the secret.
- Provider failover and live Groq and Gemini calls were verified in December 2026; OpenRouter and OpenAI-compatible providers are implemented but were not part of that live verification.
- Ball history covers the latest twelve matches, about an hour and a half. A fan away for longer replays from the oldest ball kept. Users, predictions, chat and summaries are kept.
- On free LLM quotas, commentary falls back to code-written lines once the daily limit is used up. A lone unknown surname opening a commentary sentence can pass the name check.
- The live site is <https://krikbuzz-live-1spu.onrender.com>. Its server (Oregon) and database (Virginia) are in different regions, which adds most of the delay between a ball and its delivery.

## License and credits

No license file is currently included in this coding-challenge deliverable. The stack uses Fastify 5, `ws`, PGlite or `pg`, React 19, Vite 7, and TypeScript 5.9, with an optional `ioredis` dependency for Redis pub/sub. Player and squad names used by the simulator are illustrative demo data, not real statistics or personal data.

# Krikbuzz Live — Architecture

This document describes how Krikbuzz Live is put together: the runtime components, the ball-delivery hot path, consistency and reconnect guarantees, the AI grounding boundary, and the deployment/scaling constraints. For setup, API examples, and the requirement-by-requirement walkthrough, see [`README.md`](./README.md). Agent workflow and memory tooling are documented in [`AGENTS.md`](./AGENTS.md).

**Status:** the full stack is implemented and verified locally (98 tests, 28/28 smoke checks, 50/50 fan-out with max 9 ms latency, Playwright browser E2E and live Groq + Gemini AI checks). Render free-hosting assets are ready (`render.yaml`, keep-alive workflow, [`HOSTING.md`](./HOSTING.md)); no public live deployment URL exists yet; see [Deployment topology](#10-deployment-topology).

---

## 1. Goals and constraints

Krikbuzz Live is a real-time cricket match centre for a coding challenge. The architecture is shaped by five constraints:

1. **A feed that never stalls.** Every ball must reach connected fans quickly (<1 s locally) and must not wait for AI generation, chat, or leaderboard work.
2. **Ordered, resumable delivery.** Balls carry a monotonically increasing per-match `seq`; a reconnecting fan ends up with every missed ball exactly once, in order, in application state before live traffic is applied (the wire may briefly carry a duplicate, which the client drops by `seq`).
3. **Server-authoritative state.** Scores, over transitions, prediction locks/scoring, roles, and moderation are enforced by the API, not the client.
4. **Grounded AI.** AI may phrase or classify, but every number it states must come from stored match facts. Unanswerable questions are refused rather than guessed.
5. **Portable persistence.** The same PostgreSQL-dialect store runs on embedded PGlite locally/tests and hosted Neon Postgres in production.

Non-goals for this challenge build: multi-region active-active writes, a real cricket data feed, production-grade secret management, and horizontally scalable simulation. Those are addressed as a roadmap in [Scaling limits and roadmap](#11-scaling-limits-and-roadmap).

---

## 2. System context

```mermaid
flowchart LR
  Fan[Fan browser / PWA]
  Admin[Admin browser]
  Web[React 19 web client]
  API[Fastify API<br/>REST + static web]
  WS[WebSocket hub<br/>/ws]
  Sim[Demo simulator]
  Engine[Ball engine]
  Store[Store<br/>transactions]
  DB[(Neon Postgres<br/>or PGlite)]
  Bus[Memory bus<br/>or Redis pub/sub]
  AI[AI services<br/>commentary / ask / summary / moderation]
  LLM[Optional LLM provider]

  Fan --> Web
  Admin --> Web
  Web -->|HTTP /api| API
  Web <-->|WS /ws?since=| WS
  Sim --> Engine
  Admin -->|POST /simulate| API
  API --> Engine
  Engine --> Store
  Store --> DB
  Engine --> Bus
  WS --> Bus
  API --> Store
  API --> AI
  Engine --> AI
  AI --> Store
  AI --> Bus
  AI --> LLM
```

The API and WebSocket server are the same Node process. In development, Vite serves the web client on `:5173` and proxies `/api` and `/ws` to the API on `:4000`. In a production-style run, the API serves `apps/web/dist` itself, so browser traffic is same-origin.

---

## 3. Repository map

```text
packages/shared/            domain types, bucket rules, cricket formatting
apps/api/src/
  app.ts                    Fastify assembly, guards, static web, error handling
  index.ts                  process entry, graceful shutdown
  config.ts                 env parsing and defaults
  routes/                   health, auth, matches, predictions, chat, ask, simulate
  game/
    engine.ts               transactional delivery, score/over/innings transitions
    simulator.ts            timer + admin step, in-process mutex
    sim-state.ts            persisted simulation state (striker, bowler, indices)
    teams.ts                demo squads and batting order
  db/
    database.ts             pg Pool / PGlite adapter, DDL
    store.ts                async data access, AsyncLocalStorage transactions
    seed.ts                 boot-seeded admin
  realtime/
    hub.ts                  per-match client sets, fan-out, slow-client policy
    bus.ts                  MemoryBus / RedisBus pub/sub
    ws.ts                   upgrade, hello, backlog replay, heartbeat
    rate-limit.ts           sliding-window chat limiter
  ai/
    llm.ts                  provider adapters, disabled fallback
    commentary.ts           post-commit one-line commentary queue
    ask.ts                  intent + fact sheet + numeric grounding
    moderation.ts           chat classification
    summary.ts              innings summary + 3 highlights
apps/web/src/               React app, components, hooks, auth, API/WS clients
scripts/                    smoke.mjs, fanout-50.mjs
graphify-out/               committed knowledge graph and report
memory/                     committed Headroom memory seed
```

---

## 4. Runtime components

| Component | Responsibility | Key invariant |
| --- | --- | --- |
| **Fastify API** | REST routing, validation, auth guards, static web, error envelope | All protected routes re-resolve the user from the DB |
| **JWT auth** | Bearer token issuance/verification, `fan`/`admin` roles | Signup always creates `fan`; only seeded admin is `admin` |
| **Store** | All SQL, mapping, transactions, leaderboard/scoring queries | Nested transaction calls join the outer transaction via `AsyncLocalStorage` |
| **Database adapter** | `pg` Pool for Neon, PGlite for local/tests; schema bootstrapping | Identical PostgreSQL DDL on both |
| **Engine** | Apply one delivery atomically; transitions; prediction scoring; publish events | Row lock (`FOR UPDATE`) serialises deliveries; publish only after commit |
| **Simulator** | Always-live demo match, one ball per interval, cycle reset | In-process mutex serialises timer ticks and admin `step()` |
| **Hub** | Per-match client registry and fan-out | One JSON serialisation per message; slow sockets are disconnected |
| **Bus** | Local or Redis pub/sub delivery | Local clients are served first; Redis failure degrades to local |
| **WS endpoint** | Upgrade, `hello`, backlog replay, heartbeat | Hub registration happens before backlog read |
| **AI services** | Commentary, Ask, moderation, innings summaries | Never block the ball commit/broadcast; numeric outputs are grounded |
| **React client** | Live scorecard, tabs, predictions, chat, Ask, offline cache | Dedupes by `seq`; refreshes `/state` on reconnect |

---

## 5. Data model

```mermaid
erDiagram
  users ||--o{ predictions : places
  users ||--o{ chat_messages : writes
  matches ||--o{ innings : has
  matches ||--o{ balls : records
  matches ||--o{ predictions : receives
  matches ||--o{ chat_messages : contains
  matches ||--o{ innings_summaries : produces

  users {
    text id PK
    text email UK
    text password_hash
    text name
    text role
    text created_at
  }
  matches {
    text id PK
    text name
    text team_a
    text team_b
    text venue
    int format_overs
    text status
    int current_innings
    int current_over
    int cycle
    text result
    text sim_state
    text created_at
    text updated_at
  }
  innings {
    text match_id FK
    int cycle
    int innings
    text batting_team
    text bowling_team
    int runs
    int wickets
    int legal_balls
    int target
    text status
  }
  balls {
    text match_id FK
    int seq
    int cycle
    int innings
    int over_number
    int ball_in_over
    int legal
    text batter
    text bowler
    int runs_batter
    int extras
    text extra_type
    int total_runs
    int wicket
    text wicket_type
    text dismissed
    int score_runs
    int score_wickets
    int score_legal_balls
    text commentary
    text commentary_status
    text created_at
  }
  predictions {
    text id PK
    text match_id FK
    text user_id FK
    int cycle
    int innings
    int over_number
    text bucket
    int points
    int scored
    text created_at
  }
  chat_messages {
    text id PK
    bigint seq
    text match_id FK
    text user_id FK
    text text
    text created_at
  }
  innings_summaries {
    text id PK
    bigint seq
    text match_id FK
    int cycle
    int innings
    text summary
    text highlights
    text created_at
  }
  meta {
    text key PK
    text value
  }
```

Key constraints:

- `balls` primary key `(match_id, seq)`; `seq` is allocated inside the delivery transaction as `maxSeq + 1` while the match row is locked.
- `predictions` has a unique constraint on `(match_id, cycle, innings, over_number, user_id)` — the database is the final authority on one prediction per fan per over.
- `chat_messages.seq` and `innings_summaries.seq` use `BIGSERIAL` for stable ordering.
- `matches.cycle` identifies the current demo loop; `balls` history is retained across cycles and `seq` never resets.
- Schema creation is idempotent (`CREATE TABLE IF NOT EXISTS`) and runs at boot.

The hosted database is Neon project `royal-band-29244294` (`krikbuzz`, `aws-us-east-1`, PostgreSQL 17). The connection string is only in the local gitignored `.env`.

---

## 6. Core flows

### 6.1 Ball delivery and fan-out (hot path)

```mermaid
sequenceDiagram
  participant S as Simulator / admin
  participant E as Engine
  participant D as Database
  participant B as Bus/Hub
  participant W as WS clients
  participant AI as Commentary/Summary

  S->>E: applyDelivery(input)
  E->>D: BEGIN
  E->>D: SELECT match ... FOR UPDATE
  E->>D: allocate seq = maxSeq + 1
  E->>D: insert ball + update innings/match
  E->>D: score completed over (predictions)
  E->>D: COMMIT
  E->>B: publish {type:"ball", seq, ...}
  B-->>W: fan-out (one serialisation)
  E->>B: prediction_result / leaderboard if over scored with predictions
  E->>B: match_state at innings end / match_reset on new cycle
  E->>AI: enqueue commentary (summary at innings end)
  AI->>D: persist commentary/summary
  AI->>B: publish commentary / innings_summary
```

Ordering rules:

1. The ball is committed before any event is published. Fans never see an uncommitted score.
2. The `ball` event is published before derived events (`prediction_result`, `leaderboard`, `match_state`).
3. Commentary and summaries are asynchronous: commentary is applied once per ball by an upsert on `seq`, and summary generation is idempotent per cycle/innings. If the AI is slow, the feed is unaffected and a grounded template is used.
4. The hub serialises a message once and writes the same JSON to every socket, avoiding per-client serialisation cost.

### 6.2 Reconnect replay

```mermaid
sequenceDiagram
  participant C as Client
  participant WS as WS endpoint
  participant H as Hub
  participant D as Database
  participant B as Bus

  C->>WS: GET /ws?matchId=demo&since=42
  WS->>D: getMatch(demo)
  D-->>WS: match
  WS->>H: add(client) before backlog read
  WS->>D: getMatchState + maxSeq
  WS-->>C: hello {seq, state}
  WS->>D: listBallsSince(42)
  loop batches of 100
    WS-->>C: ball frames in seq order
  end
  B-->>H: live events during replay
  H->>H: queue in LiveClient.pending
  WS->>H: markReady()
  H-->>C: flush queued live events
```

Why this is race-free:

- The socket is registered with the hub **before** the async backlog query. Any ball published while the backlog is being read is queued in `LiveClient.pending`.
- `hello` carries the latest `seq` for display but is **not** a replay cursor. The backlog follows it.
- A ball can legitimately appear in both the backlog and the queued live stream if it commits during the replay window. The client dedupes by `seq`; the server does not need a distributed lock.
- Clients persist the highest contiguous `seq`, ignore `seq <= lastSeq`, and reconnect immediately if they observe a gap.

Backpressure: the hub closes a socket whose `bufferedAmount()` exceeds 512 KB with code `1013`; it reconnects with `since`. The replay buffer is bounded at 10,000 frames. Heartbeat pings run every 30 s and half-open sockets are terminated.

### 6.3 Predictions and leaderboard

- The **open over** is the current over if zero legal balls have been bowled in it, otherwise the next over.
- A prediction is accepted only for the open over and only once per fan per over/innings/cycle. Non-open overs return `409 prediction_locked`; duplicates return `409 prediction_exists`.
- When an over completes (or an innings ends early), the engine sums that over's `total_runs` (including extras), assigns 10 points for the exact bucket, 3 for an adjacent bucket, and 0 otherwise, and publishes `prediction_result` plus a fresh `leaderboard` when any predictions were scored.
- Leaderboard ordering is points, then exact hits, then earliest prediction, with a stable tiebreak.

### 6.4 Chat and moderation

1. Bearer auth resolves the fan.
2. Text is whitespace-normalised and length-limited (280 characters).
3. The in-process sliding-window limiter enforces 5 messages per 10 seconds per fan (`429 rate_limited`, `Retry-After`).
4. Moderation runs before storage/broadcast. A block returns `422 moderation_blocked`; nothing is persisted or published.
5. Clean messages are inserted, mapped with the author name, and published as `chat`.

The limiter is per process. A multi-instance deployment needs a shared limiter (for example Redis) to preserve the global limit.

### 6.5 Grounded "Ask the match"

```text
question
  -> typed fact sheet from Store
     (innings, score, run rates, target, cards, over scores,
      last wicket, boundaries, striker, leaderboard, summaries)
  -> intent classification (rules; optional LLM only when rules return unknown)
  -> deterministic template answer assembled from those facts
  -> if LLM enabled and the answer is not a refusal:
       ask the model to rephrase the verified answer
       numbersAreGrounded(rephrase, facts)
         pass -> return the rephrased answer
         fail -> return the verified template
  -> unknown/unanswerable -> digit-free refusal
  -> every response carries { answer, intent, grounded: true }
```

The LLM never queries the database and never receives write access. It can only classify an unknown question or rephrase an already-grounded answer. Every numeric token in model output must appear in the fact sheet. Commentary and summaries use the same principle with ball/innings facts.

### 6.6 Commentary and innings summaries

- Commentary is queued after the ball commit with bounded concurrency and a bounded queue (2 workers, 40 pending). If the queue is full or the model fails, a deterministic template line is generated.
- Accepted model commentary must be one line, within length limits, and numerically grounded.
- At innings end, the summary service reads stored cards/overs/boundaries, produces at most two sentences plus three highlights, optionally rephrases under the numeric guard, persists the result, and publishes `innings_summary`.
- Both services stop cleanly during shutdown; commentary is keyed by ball `seq` and summary generation is idempotent per cycle/innings.

### 6.7 Authentication and authorization

- Signup hashes the password (scrypt) and always assigns `fan`.
- Login verifies the hash and issues a signed JWT with the user id and role.
- Every protected request re-reads the user row, so role changes and deleted users take effect immediately; the JWT is not the sole source of role truth.
- `/simulate` uses `requireAdmin`; a fan receives `403`.
- The seeded admin is created on boot only if missing; credentials are configurable via `ADMIN_EMAIL`/`ADMIN_PASSWORD`.

---

## 7. Consistency and concurrency

| Concern | Mechanism |
| --- | --- |
| Concurrent deliveries | `SELECT ... FOR UPDATE` on the match row inside the delivery transaction; `seq` allocated under that lock |
| Nested transactions | `AsyncLocalStorage<SqlExecutor>` lets `Store` methods join the active transaction |
| PGlite single connection | All queries/transactions are serialised through a promise queue |
| Neon pooling | `pg` Pool with `max: 8`; `BEGIN`/`COMMIT`/`ROLLBACK` are explicit |
| Simulator ticks vs admin step | In-process mutex (`exclusive`) serialises both |
| Duplicate predictions | Database unique constraint plus an application-level 409 mapping |
| Event ordering | Publish only after commit; ball before derived events; per-socket queue preserves order during replay |
| Cycle reset | New cycle rows created; ball history retained; `seq` keeps increasing |

The design is **single-writer per match** by construction. That is sufficient for the demo and simple to reason about, but it means ball throughput is bounded by one transaction commit at a time per match.

---

## 8. Security boundaries

- Passwords are hashed; password hashes are never returned by the API.
- JWTs use HMAC with a configurable secret and TTL (default 7 days).
- CORS is configurable; the default allows the configured origins (or all in development).
- Responses set `X-Content-Type-Options`, `X-Frame-Options`, and `Referrer-Policy`.
- Request bodies are limited to 64 KB; chat text is length-limited; WS frames are limited to 4 KB.
- Moderation happens before persistence, so blocked text is not stored.
- The AI provider, when enabled, receives only the question/facts needed for the task; it has no database credentials or write path.
- `.env` is gitignored; only `.env.example` is tracked. Development defaults must be changed for any shared deployment.

---

## 9. Failure handling

| Failure | Behaviour |
| --- | --- |
| AI provider timeout/error | Template fallback; request still succeeds |
| Redis unavailable | Warn and fall back to `MemoryBus`; local fan-out continues |
| Slow WebSocket consumer | Closed with `1013` after 512 KB buffered; reconnect replays |
| Half-open socket | Heartbeat terminates after a missed pong |
| Invalid/unknown match on WS upgrade | 400/404 upgrade rejection |
| Duplicate prediction | `409 prediction_exists` |
| Non-open over prediction | `409 prediction_locked` with `openOver` hint |
| Chat flood | `429 rate_limited` with `Retry-After` |
| Moderation block | `422 moderation_blocked`; not stored/broadcast |
| Unknown API route | 404 JSON, or SPA `index.html` for non-API GETs |
| Unhandled server error | Logged; generic 500 without internal details |
| Graceful shutdown | Stops simulator, AI queues, WS, bus, then closes the store/database |

---

## 10. Deployment topology

### Current verified environment

- **GitHub:** public repository `https://github.com/aayusharyaiam/krikbuzz`.
- **Database:** PostgreSQL via `DATABASE_URL`; Neon project `royal-band-29244294` is provisioned (PostgreSQL 17, `aws-us-east-1`), and any Postgres URL (including Supabase Free) works the same way. `DATABASE_URL` is local-only.
- **Local:** PGlite, or the built API serving `apps/web/dist` on `:4000` (`pnpm build && pnpm start`).
- **Free single-instance host (prepared):** `render.yaml` defines a Render Free web service (`oregon`, `master`, build `corepack enable && pnpm install --frozen-lockfile --prod=false && pnpm build`, start `node apps/api/dist/index.js`, health check `/api/health`, `autoDeployTrigger: checksPass`). `.github/workflows/ci.yml` runs typecheck, tests, build, production-server contract smoke and 50-fan WebSocket fan-out on pushes/PRs; Render deploys `master` only after that CI workflow is green. `.github/workflows/keepalive.yml` plus `scripts/keepalive.mjs` ping `/api/health` every 10 minutes using the `APP_URL` repository variable (skipping cleanly with a notice until that variable is set) so Render does not spin down after 15 idle minutes. `HOSTING.md` covers Blueprint and manual setup, CI/CD, free-tier hour/compute math (Neon Free cannot sustain a 24/7 simulator for a full month; Supabase Free is recommended for round-the-clock demos, or let the service sleep), storage retention, and troubleshooting.
- **Vercel:** not deployed. The CLI is logged out, and the API is a long-lived Fastify + `ws` process with an in-process simulator, which does not fit Vercel serverless functions.

### Recommended production topology

```mermaid
flowchart LR
  U[Users] --> CDN[CDN / static web]
  U -->|HTTPS + WSS| LB[L4/L7 load balancer<br/>sticky sessions]
  LB --> A1[API + WS instance 1]
  LB --> A2[API + WS instance 2]
  A1 <--> R[(Redis pub/sub)]
  A2 <--> R
  A1 --> N[(Neon Postgres)]
  A2 --> N
  L[Single simulator leader] --> N
  L --> R
```

- Deploy the API (which can also serve the web build) on a persistent container/VM host with WebSocket support: Fly.io, Render, Railway, ECS, or equivalent.
- Use Neon for Postgres and the Neon pooler/PgBouncer for connection management.
- Enable `REDIS_URL` when running more than one API/WS instance so the hub relays messages across instances.
- Run the simulator as a **single leader** (one process or a job guarded by a Postgres advisory lock). Multiple simulators would generate duplicate balls even with Redis.
- Use sticky sessions at the load balancer for WebSocket connections (or a shared connection registry) so upgrades and frames reach the same instance.
- Optionally host only the static web build on Vercel and point it at the separately hosted API; the current client is same-origin, so this requires adding explicit API/WS base-URL configuration.

---

## 11. Scaling limits and roadmap

At 100,000 concurrent fans, the first bottlenecks are structural:

1. **Single Node event loop + in-memory hub + per-socket buffers.** 100k sockets need a gateway fleet, not one process. The 512 KB slow-client cutoff protects memory but does not increase capacity.
2. **One Postgres transaction per ball with `FOR UPDATE` and a synchronous commit before broadcast.** Commit latency and the pool (`max: 8` per process) become the throughput ceiling.
3. **A single in-process simulator.** It is not horizontally scalable; multiple instances would duplicate balls. Redis relays messages but does not elect a simulator leader.
4. **Reconnect storms.** `since=0` replays and unbatched reads can overwhelm the database; replay batching and cursor discipline help, but large backlogs need pagination/limits.
5. **In-process rate limiting and chat/prediction writes.** Global limits require a shared store.

Ordered mitigations:

1. Separate stateless WS gateway fleet behind sticky L4 + the existing Redis pub/sub bus.
2. Single-leader simulator (advisory lock or dedicated worker).
3. Cache hot match snapshots and leaderboards; avoid per-connection database reads.
4. Batch/stream ball events and fan out through Redis/NATS streams; keep bounded per-socket queues.
5. Scale API instances horizontally with PgBouncer/Neon pooling.
6. Serve the static web build from a CDN.
7. Add connection limits, replay pagination, and a shared rate limiter.

Metrics to watch: p99 fan-out latency, event-loop lag, open WebSocket count, per-socket buffered bytes, database pool wait, transaction commit time, Redis pub/sub lag, reconnect rate, and replay backlog size.

---

## 12. Observability and testing

- **Unit/integration tests:** 11 shared, 66 API (in-memory PGlite, including quota-resilient failover and ball-retention tests), 21 web — 98 total.
- **End-to-end smoke:** `scripts/smoke.mjs` exercises health, auth, roles, matches, replay, live fan-out, balls/state, predictions, leaderboard, chat/moderation, grounded Ask/refusal, and commentary. It runs in GitHub Actions CI alongside typecheck, tests, build and the 50-fan fan-out benchmark.
- **Fan-out benchmark:** `scripts/fanout-50.mjs` connects 50 concurrent WS clients and asserts one live ball reaches all of them within 1 s.
- **Browser verification:** Playwright audits at 390×844, 820×1180 and 1440×900 plus a full E2E at mobile width: no horizontal overflow, self-hosted fonts loaded, live WebSocket updates, signup/session, locked prediction, chat, grounded and refused Ask, leaderboard, scorecards, keyboard tabs/skip link, offline banner, accessible labels, touch-target sizes and zero console errors.
- **Graphify:** `graphify-out/` contains the code knowledge graph and report for architecture queries; refresh with `graphify update .`.
- **Headroom:** `memory/krikbuzz-memories.json` seeds durable project memory; see `AGENTS.md`.

Current verified results: typecheck passes; all 98 tests pass; production build succeeds; smoke 28/28 (including against the production single-origin server); 50/50 fans received one ball within 1000 ms (min 8 ms, avg 9 ms, max 9 ms); the Playwright UI audit and E2E report no failures or console errors; live Groq (`openai/gpt-oss-20b`) + Gemini (`gemini-3.5-flash-lite`) commentary, grounded Ask, moderation and failover were verified against the real APIs. Redis pub/sub (G1) remains the only implemented path not runtime-tested here (no `redis-server`).

---

## 13. Key decisions and trade-offs

| Decision | Why | Trade-off |
| --- | --- | --- |
| Same-origin Fastify + static web | Simple deployment and no CORS/WS split in dev/prod | API host must be persistent; not Vercel-serverless friendly |
| PostgreSQL dialect with PGlite | Neon in production, zero-setup local/tests, one `Store` implementation | PGlite serialises queries and is slower in tests |
| Monotonic `seq` + replay | Deterministic ordering and gap-free reconnect without complex client state | Backlog reads and replay buffering add complexity |
| Row lock per delivery | Correct score/seq/prediction updates under concurrency | Throughput limited to one delivery at a time per match |
| Post-commit broadcast | Fans never see uncommitted state | A crash after commit but before broadcast is recovered by reconnect replay |
| In-process simulator | Always-live demo with no external scheduler | Not horizontally scalable without leader election |
| Grounded templates + optional LLM | Works with no key; deterministic tests; no invented stats | LLM value is limited to classification/rephrasing |
| Ordered LLM failover + background rationing | Free quotas survive a 24/7 simulator; Ask and moderation stay responsive | Background commentary is template-only most of the time by default |
| 5-cycle ball retention | Keeps free Postgres storage bounded despite 43,200 balls/day | Very old deliveries cannot be replayed and are not in the feed |
| Render Free Blueprint + 10-min keep-alive | No-card free single-instance host compatible with long-lived WebSockets/simulator | 750 instance hours/month is tight; database compute quota can still bind |
| In-memory hub, optional Redis bus | Zero dependencies locally; scale-out path exists | Multi-instance fan-out requires Redis and sticky sessions |
| In-process chat limiter | Simple and fast for one instance | Not a global limit across instances |

---

## 14. Related documents

- [`README.md`](./README.md) — setup, API reference, WebSocket protocol, environment variables, deployment status, and the challenge walkthrough answers.
- [`HOSTING.md`](./HOSTING.md) — Render Blueprint deployment, free Postgres choice, 10-minute keep-alive, AI quota behaviour and troubleshooting.
- [`AGENTS.md`](./AGENTS.md) — agent conventions, Graphify/Headroom workflow, commit and verification expectations.
- [`graphify-out/GRAPH_REPORT.md`](./graphify-out/GRAPH_REPORT.md) — generated code graph summary and god nodes.
- [`memory/krikbuzz-memories.json`](./memory/krikbuzz-memories.json) — durable Headroom project memory seed.

# Graph Report - krikbuzz  (2026-12-25)

## Corpus Check
- 97 files · ~69,953 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 4 file(s) not represented in the graph (top: .mdc 1, .example 1, (none) 1)

## Summary
- 950 nodes · 2229 edges · 43 communities (37 shown, 6 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 119 edges (avg confidence: 0.84)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `18f94120`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Store
- api/package.json
- engine.ts
- scripts
- web/package.json
- guards.ts
- compilerOptions
- helpers.ts
- LlmClient
- database.ts
- format.ts
- shared/src/index.ts
- llm.ts
- MatchSocket
- Ball
- Simulator
- MatchPage.tsx
- store.ts
- keepalive.mjs
- buildApp
- api.ts
- services
- dependencies
- auth.ts
- realtime/ws.ts
- live-check.mjs
- env
- UniqueViolationError
- shared/package.json
- SlidingWindowLimiter
- config.ts
- pnpm-workspace.yaml
- sw.js
- RedisBus
- registerMatchRoutes
- .getMatchState
- .run
- scripts
- app.ts
- Sidebar.tsx
- Scoreboard.tsx
- PGliteDatabase

## God Nodes (most connected - your core abstractions)
1. `Store` - 74 edges
2. `Ball` - 40 edges
3. `buildApp()` - 38 edges
4. `MatchState` - 28 edges
5. `AppContext` - 25 edges
6. `Hub` - 22 edges
7. `LlmClient` - 21 edges
8. `formatOvers()` - 19 edges
9. `Simulator` - 18 edges
10. `registerMatchRoutes()` - 18 edges

## Surprising Connections (you probably didn't know these)
- `StepResult` --references--> `Ball`  [EXTRACTED]
  apps/api/src/game/simulator.ts → packages/shared/src/types.ts
- `AskPanelProps` --references--> `MatchState`  [EXTRACTED]
  apps/web/src/components/AskPanel.tsx → packages/shared/src/types.ts
- `LeaderboardPanelProps` --references--> `LeaderboardEntry`  [EXTRACTED]
  apps/web/src/components/LeaderboardPanel.tsx → packages/shared/src/types.ts
- `InningsFacts` --references--> `Ball`  [EXTRACTED]
  apps/api/src/ai/ask.ts → packages/shared/src/types.ts
- `InningsFacts` --references--> `BattingStat`  [EXTRACTED]
  apps/api/src/ai/ask.ts → packages/shared/src/types.ts

## Import Cycles
- None detected.

## Communities (43 total, 6 thin omitted)

### Community 0 - "Store"
Cohesion: 0.14
Nodes (3): mapBall(), Store, read()

### Community 1 - "api/package.json"
Cohesion: 0.12
Nodes (21): devDependencies, tsup@9.0.0, tsx@4.23.16, @types/node@26.6.12, @types/pg@^8.23.1, @types/web-push@^3.6.4, @types/ws@8.18.2, typescript@5.9.3 (+13 more)

### Community 2 - "engine.ts"
Cohesion: 0.10
Nodes (8): SummaryInput, AppError, Bus, createBus(), MemoryBus, MessageHandler, Hub, SLOW_CLIENT_BUFFER_BYTES

### Community 3 - "scripts"
Cohesion: 0.09
Nodes (23): description, devDependencies, typescript@5.9.3, engines, node, typescript, name, packageManager (+15 more)

### Community 4 - "web/package.json"
Cohesion: 0.05
Nodes (49): dependencies, @fontsource-variable/source-sans-3@^5.3.2, @krikbuzz/shared@workspace:*, react@19.3.1, react-dom@19.3.1, react-router-dom@7.18.8, devDependencies, @types/react@19.2.7 (+41 more)

### Community 5 - "guards.ts"
Cohesion: 0.20
Nodes (14): AuthUser, bearerToken(), requireAdmin(), requireAuth(), fastify, FastifyRequest, resolveUser(), encode() (+6 more)

### Community 6 - "compilerOptions"
Cohesion: 0.06
Nodes (28): compilerOptions, lib, types, extends, include, compilerOptions, jsx, lib (+20 more)

### Community 7 - "helpers.ts"
Cohesion: 0.08
Nodes (32): DISMISSALS, kindOf(), templateCommentary(), VARIANTS, commentaryFacts(), commentaryIsGrounded(), extractNumbers(), hasForeignNames() (+24 more)

### Community 8 - "LlmClient"
Cohesion: 0.16
Nodes (7): AskService, LlmClient, ABUSIVE_PATTERNS, disguises(), ModerationResult, ModerationService, STRICT_PATTERNS

### Community 9 - "database.ts"
Cohesion: 0.12
Nodes (4): Database, OpenDatabaseOptions, PgDatabase, SqlExecutor

### Community 10 - "format.ts"
Cohesion: 0.12
Nodes (19): ChatPanel(), ChatPanelProps, BUCKET_HINTS, PredictPanel(), PredictPanelProps, ApiError, apiFetch(), Chase (+11 more)

### Community 11 - "shared/src/index.ts"
Cohesion: 0.20
Nodes (11): bundleToView(), useMatch(), appendChat(), applyCommentary(), buildSocketUrl(), defaultSocketUrl(), MatchSocketOptions, mergeBalls() (+3 more)

### Community 12 - "llm.ts"
Cohesion: 0.09
Nodes (25): ALL_PROVIDERS, createLlm(), DEFAULTS, disabledClient, DURATION_MS, FallbackLlmClient, findRetryDelay(), HttpLlmClient (+17 more)

### Community 13 - "MatchSocket"
Cohesion: 0.13
Nodes (3): MatchSocket, FakeSocket, harness()

### Community 14 - "Ball"
Cohesion: 0.17
Nodes (30): AskFacts, DeliveryOutcome, ScoreboardProps, ScorecardPanelProps, SidebarProps, EMPTY, MatchView, MyPredictionResult (+22 more)

### Community 16 - "MatchPage.tsx"
Cohesion: 0.17
Nodes (15): LeaderboardPanel(), LeaderboardPanelProps, ScorecardPanel(), TabItem, Tabs(), TabsProps, api, ballAnnouncement() (+7 more)

### Community 17 - "store.ts"
Cohesion: 0.06
Nodes (59): answerIntent(), AskIntent, bowlingLine(), buildFacts(), count(), detectIntent(), findPlayer(), findTeam() (+51 more)

### Community 18 - "keepalive.mjs"
Cohesion: 0.05
Nodes (38): description, required, type, concurrency, cancel-in-progress, group, APP_URL, app_url (+30 more)

### Community 19 - "buildApp"
Cohesion: 0.17
Nodes (8): CommentaryService, SummaryService, buildApp(), openDatabase(), Engine, registerChatRoutes(), registerHealthRoute(), registerSimulateRoutes()

### Community 20 - "api.ts"
Cohesion: 0.22
Nodes (10): AnswerItem, AskPanel(), ask(), submit(), toggleVoice(), AskPanelProps, getRecognitionCtor(), SpeechRecognitionCtor (+2 more)

### Community 21 - "services"
Cohesion: 0.12
Nodes (16): generateValue, key, sync, value, services, autoDeployTrigger, branch, buildCommand (+8 more)

### Community 22 - "dependencies"
Cohesion: 0.12
Nodes (17): dependencies, @electric-sql/pglite@^0.6.3, fastify@5.12.10, @fastify/cors@11.4.3, @fastify/static@11.0.0, ioredis@6.2.0, @krikbuzz/shared@workspace:*, pg@^8.23.1 (+9 more)

### Community 23 - "auth.ts"
Cohesion: 0.27
Nodes (10): derive(), hashPassword(), verifyPassword(), seedAdmin(), mapUser(), LoginBody, loginSchema, registerAuthRoutes() (+2 more)

### Community 24 - "realtime/ws.ts"
Cohesion: 0.11
Nodes (9): ClientSink, attachWebSocket(), handleConnection(), onUpgrade(), LiveClient, parseWsQuery(), rejectUpgrade(), WsHandle (+1 more)

### Community 25 - "live-check.mjs"
Cohesion: 0.05
Nodes (43): concurrency, cancel-in-progress, group, name, on, pull_request, push, workflow_dispatch (+35 more)

### Community 26 - "env"
Cohesion: 0.07
Nodes (30): ADMIN_PASSWORD, BALL_INTERVAL_MS, DATABASE_URL, GEMINI_API_KEY, GROQ_API_KEY, HOST, LLM_PROVIDERS, NODE_ENV (+22 more)

### Community 27 - "UniqueViolationError"
Cohesion: 0.33
Nodes (3): isUniqueViolation(), mapPrediction(), UniqueViolationError

### Community 28 - "shared/package.json"
Cohesion: 0.15
Nodes (14): devDependencies, typescript@5.9.3, vitest@4.1.12, exports, typescript, vitest, name, private (+6 more)

### Community 29 - "SlidingWindowLimiter"
Cohesion: 0.19
Nodes (6): LimitResult, RateLimiter, RedisWindowLimiter, SlidingWindowLimiter, askSchema, registerAskRoutes()

### Community 30 - "config.ts"
Cohesion: 0.24
Nodes (5): BuildAppOptions, DEMO_MATCH, config, packageRoot, PushSender

### Community 31 - "pnpm-workspace.yaml"
Cohesion: 0.50
Nodes (3): allowBuilds, esbuild, packages

### Community 34 - "registerMatchRoutes"
Cohesion: 0.21
Nodes (4): mapChat(), clamp(), parseIntParam(), registerMatchRoutes()

### Community 36 - ".run"
Cohesion: 0.24
Nodes (5): inningsFacts(), count(), mapSummary(), plural(), loadScorecard()

### Community 37 - "scripts"
Cohesion: 0.29
Nodes (7): scripts, build, dev, start, test, test:watch, typecheck

### Community 38 - "app.ts"
Cohesion: 0.22
Nodes (11): createGuards(), AppConfig, AppContext, isPushEndpoint(), PUSH_HOSTS, PushService, chatSchema, registerPushRoutes() (+3 more)

### Community 39 - "Sidebar.tsx"
Cohesion: 0.70
Nodes (4): keyStats(), plural(), Sidebar(), howOut()

### Community 41 - "Scoreboard.tsx"
Cohesion: 0.34
Nodes (12): BallFeed(), BallFeedProps, outcome(), OverSummary(), ballClass(), Scoreboard(), totalOf(), chaseOf() (+4 more)

## Knowledge Gaps
- **6 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Store` connect `Store` to `engine.ts`, `registerMatchRoutes`, `.run`, `guards.ts`, `app.ts`, `helpers.ts`, `LlmClient`, `database.ts`, `.commitDelivery`, `.getMatchState`, `Simulator`, `store.ts`, `buildApp`, `auth.ts`, `realtime/ws.ts`, `UniqueViolationError`, `config.ts`?**
  _High betweenness centrality (0.066) - this node is a cross-community bridge._
- **Are the 7 inferred relationships involving `buildApp()` (e.g. with `.stop()` and `.stop()`) actually correct?**
  _`buildApp()` has 7 INFERRED edges - model-reasoned connections that need verification._
- **Should `Store` be split into smaller, more focused modules?**
  _Cohesion score 0.14492753623188406 - nodes in this community are weakly interconnected._
- **Why does `Ball` connect `Ball` to `Store`, `engine.ts`, `.getMatchState`, `app.ts`, `helpers.ts`, `.commitDelivery`, `Scoreboard.tsx`, `Sidebar.tsx`, `format.ts`, `shared/src/index.ts`, `Simulator`, `store.ts`, `buildApp`?**
  _High betweenness centrality (0.048) - this node is a cross-community bridge._
- **Should `api/package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.11857707509881422 - nodes in this community are weakly interconnected._
- **Why does `react` connect `MatchPage.tsx` to `web/package.json`, `Scoreboard.tsx`, `format.ts`, `Ball`, `api.ts`?**
  _High betweenness centrality (0.047) - this node is a cross-community bridge._
- **Should `engine.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.10256410256410256 - nodes in this community are weakly interconnected._
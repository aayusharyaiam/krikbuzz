# Graph Report - krikbuzz  (2026-12-25)

## Corpus Check
- 96 files · ~72,330 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 4 file(s) not represented in the graph (top: .mdc 1, .example 1, (none) 1)

## Summary
- 975 nodes · 2131 edges · 41 communities (36 shown, 5 thin omitted)
- Extraction: 94% EXTRACTED · 6% INFERRED · 0% AMBIGUOUS · INFERRED: 119 edges (avg confidence: 0.84)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `a739041d`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Store
- api/package.json
- simulator.ts
- scripts
- web/package.json
- guards.ts
- compilerOptions
- helpers.ts
- LlmClient
- Database
- format.ts
- AuthContext.tsx
- llm.ts
- useMatch.ts
- types.ts
- Simulator
- MatchPage.tsx
- ai/ask.ts
- keepalive.mjs
- commentary.ts
- api.ts
- services
- store.ts
- auth.ts
- Hub
- live-check.mjs
- env
- UniqueViolationError
- shared/package.json
- .initSimState
- config.ts
- pnpm-workspace.yaml
- sw.js
- ChatPanel.tsx
- PushService
- registerMatchRoutes
- predictions.ts
- app.ts
- Engine
- Scoreboard.tsx
- PGliteDatabase

## God Nodes (most connected - your core abstractions)
1. `Store` - 74 edges
2. `buildApp()` - 38 edges
3. `Ball` - 25 edges
4. `AppContext` - 25 edges
5. `Hub` - 22 edges
6. `LlmClient` - 21 edges
7. `Simulator` - 18 edges
8. `registerMatchRoutes()` - 18 edges
9. `MatchPage()` - 17 edges
10. `MatchSocket` - 16 edges

## Surprising Connections (you probably didn't know these)
- `BallFeedProps` --references--> `Ball`  [EXTRACTED]
  apps/web/src/components/BallFeed.tsx → packages/shared/src/types.ts
- `AskPanelProps` --references--> `MatchState`  [EXTRACTED]
  apps/web/src/components/AskPanel.tsx → packages/shared/src/types.ts
- `ScorecardPanel()` --calls--> `formatOvers()`  [EXTRACTED]
  apps/web/src/components/ScorecardPanel.tsx → packages/shared/src/cricket.ts
- `AuthUser` --references--> `Role`  [EXTRACTED]
  apps/api/src/auth/guards.ts → packages/shared/src/types.ts
- `TokenPayload` --references--> `Role`  [EXTRACTED]
  apps/api/src/auth/jwt.ts → packages/shared/src/types.ts

## Import Cycles
- None detected.

## Communities (41 total, 5 thin omitted)

### Community 0 - "Store"
Cohesion: 0.15
Nodes (3): mapBall(), Store, read()

### Community 1 - "api/package.json"
Cohesion: 0.06
Nodes (45): dependencies, @electric-sql/pglite@^0.6.3, fastify@5.12.10, @fastify/cors@11.4.3, @fastify/static@11.0.0, ioredis@6.2.0, @krikbuzz/shared@workspace:*, pg@^8.23.1 (+37 more)

### Community 2 - "simulator.ts"
Cohesion: 0.19
Nodes (14): AskFacts, InningsRow, MatchRow, DeliveryInput, DeliveryOutcome, plural(), parseSimState(), SimState (+6 more)

### Community 3 - "scripts"
Cohesion: 0.09
Nodes (23): description, devDependencies, typescript@5.9.3, engines, node, typescript, name, packageManager (+15 more)

### Community 4 - "web/package.json"
Cohesion: 0.07
Nodes (37): dependencies, @fontsource-variable/inter@^5.3.2, @fontsource-variable/jetbrains-mono@^5.3.1, @fontsource-variable/space-grotesk@^5.3.1, @krikbuzz/shared@workspace:*, react@19.3.1, react-dom@19.3.1, react-router-dom@7.18.8 (+29 more)

### Community 5 - "guards.ts"
Cohesion: 0.22
Nodes (14): AuthUser, bearerToken(), createGuards(), requireAdmin(), requireAuth(), fastify, FastifyRequest, resolveUser() (+6 more)

### Community 6 - "compilerOptions"
Cohesion: 0.06
Nodes (28): compilerOptions, lib, types, extends, include, compilerOptions, jsx, lib (+20 more)

### Community 7 - "helpers.ts"
Cohesion: 0.14
Nodes (19): BuiltApp, bearer(), disabledTestLlm, get(), login(), loginAdmin(), makeApp(), post() (+11 more)

### Community 8 - "LlmClient"
Cohesion: 0.13
Nodes (7): AskService, LlmClient, ABUSIVE_PATTERNS, disguises(), ModerationResult, STRICT_PATTERNS, FakeLlm

### Community 10 - "format.ts"
Cohesion: 0.15
Nodes (10): BUCKET_HINTS, PredictPanel(), PredictPanelProps, openOverFor(), OpenOverInfo, predictionOutcomeClass(), predictionOutcomeLabel(), ball (+2 more)

### Community 11 - "AuthContext.tsx"
Cohesion: 0.17
Nodes (18): App(), AppRoutes(), BrandMark(), Footer(), Header(), NotFound(), AuthContext, AuthProvider() (+10 more)

### Community 12 - "llm.ts"
Cohesion: 0.09
Nodes (24): ALL_PROVIDERS, createLlm(), DEFAULTS, disabledClient, DURATION_MS, FallbackLlmClient, findRetryDelay(), HttpLlmClient (+16 more)

### Community 13 - "useMatch.ts"
Cohesion: 0.07
Nodes (23): bundleToView(), EMPTY, MyPredictionResult, useMatch(), stateAfterBall(), applyBallToCards(), change(), cacheKey() (+15 more)

### Community 14 - "types.ts"
Cohesion: 0.17
Nodes (21): LeaderboardPanelProps, MEDALS, ScorecardPanelProps, MatchBundle, RequestOptions, CachedScorecard, StoredAuth, AuthResponse (+13 more)

### Community 16 - "MatchPage.tsx"
Cohesion: 0.18
Nodes (15): LeaderboardPanel(), ScorecardPanel(), TabItem, Tabs(), TabsProps, api, ballAnnouncement(), decodeKey() (+7 more)

### Community 17 - "ai/ask.ts"
Cohesion: 0.14
Nodes (14): answerIntent(), AskIntent, bowlingLine(), count(), detectIntent(), findPlayer(), findTeam(), InningsFacts (+6 more)

### Community 18 - "keepalive.mjs"
Cohesion: 0.05
Nodes (38): description, required, type, concurrency, cancel-in-progress, group, APP_URL, app_url (+30 more)

### Community 19 - "commentary.ts"
Cohesion: 0.09
Nodes (28): CommentaryService, DISMISSALS, kindOf(), templateCommentary(), VARIANTS, commentaryFacts(), commentaryIsGrounded(), extractNumbers() (+20 more)

### Community 20 - "api.ts"
Cohesion: 0.22
Nodes (10): AnswerItem, AskPanel(), ask(), submit(), toggleVoice(), AskPanelProps, getRecognitionCtor(), SpeechRecognitionCtor (+2 more)

### Community 21 - "services"
Cohesion: 0.12
Nodes (16): generateValue, key, sync, value, services, autoDeployTrigger, branch, buildCommand (+8 more)

### Community 22 - "store.ts"
Cohesion: 0.12
Nodes (8): BallPosition, BallRow, ChatRow, OverScoreRow, PredictionRow, RETAIN_BALL_CYCLES, SummaryRow, UserRow

### Community 23 - "auth.ts"
Cohesion: 0.12
Nodes (15): derive(), hashPassword(), verifyPassword(), seedAdmin(), mapUser(), LimitResult, RedisWindowLimiter, SlidingWindowLimiter (+7 more)

### Community 24 - "Hub"
Cohesion: 0.05
Nodes (17): Bus, createBus(), MemoryBus, MessageHandler, RedisBus, RedisLike, ClientSink, Hub (+9 more)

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

### Community 29 - ".initSimState"
Cohesion: 0.40
Nodes (3): squadFor(), SQUADS, TeamSquad

### Community 30 - "config.ts"
Cohesion: 0.17
Nodes (8): BuildAppOptions, DEMO_MATCH, config, packageRoot, openDatabase(), OpenDatabaseOptions, PushSender, WsHandle

### Community 31 - "pnpm-workspace.yaml"
Cohesion: 0.50
Nodes (3): allowBuilds, esbuild, packages

### Community 33 - "ChatPanel.tsx"
Cohesion: 0.24
Nodes (6): AuthContextValue, ChatPanel(), ChatPanelProps, clockTime(), timeAgo(), PublicUser

### Community 36 - "registerMatchRoutes"
Cohesion: 0.16
Nodes (9): buildFacts(), inningsFacts(), mapChat(), mapInnings(), mapSummary(), clamp(), loadScorecard(), parseIntParam() (+1 more)

### Community 37 - "predictions.ts"
Cohesion: 0.22
Nodes (4): openPredictionOf(), LockedError, predictionSchema, registerPredictionRoutes()

### Community 38 - "app.ts"
Cohesion: 0.14
Nodes (16): ModerationService, buildApp(), AppConfig, AppContext, PushSubscriptionRow, isPushEndpoint(), PUSH_HOSTS, RateLimiter (+8 more)

### Community 40 - "Engine"
Cohesion: 0.16
Nodes (3): AppError, Engine, deliver()

### Community 41 - "Scoreboard.tsx"
Cohesion: 0.21
Nodes (13): BallFeed(), BallFeedProps, deliverySummary(), labelClass(), chipClass(), CONNECTION_TEXT, Scoreboard(), ScoreboardProps (+5 more)

## Knowledge Gaps
- **5 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Store` connect `Store` to `simulator.ts`, `PushService`, `registerMatchRoutes`, `guards.ts`, `app.ts`, `LlmClient`, `Database`, `Engine`, `Simulator`, `ai/ask.ts`, `commentary.ts`, `store.ts`, `auth.ts`, `Hub`, `UniqueViolationError`, `config.ts`?**
  _High betweenness centrality (0.076) - this node is a cross-community bridge._
- **Are the 7 inferred relationships involving `buildApp()` (e.g. with `.stop()` and `.stop()`) actually correct?**
  _`buildApp()` has 7 INFERRED edges - model-reasoned connections that need verification._
- **Should `Store` be split into smaller, more focused modules?**
  _Cohesion score 0.14666666666666667 - nodes in this community are weakly interconnected._
- **Why does `react` connect `MatchPage.tsx` to `ChatPanel.tsx`, `web/package.json`, `Scoreboard.tsx`, `format.ts`, `AuthContext.tsx`, `useMatch.ts`, `types.ts`, `api.ts`?**
  _High betweenness centrality (0.051) - this node is a cross-community bridge._
- **Should `api/package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.056429232192414434 - nodes in this community are weakly interconnected._
- **Why does `fastify` connect `app.ts` to `api/package.json`, `registerMatchRoutes`, `guards.ts`, `predictions.ts`, `helpers.ts`, `auth.ts`, `config.ts`?**
  _High betweenness centrality (0.028) - this node is a cross-community bridge._
- **Should `scripts` be split into smaller, more focused modules?**
  _Cohesion score 0.08695652173913043 - nodes in this community are weakly interconnected._
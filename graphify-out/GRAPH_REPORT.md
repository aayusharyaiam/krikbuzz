# Graph Report - krikbuzz  (2026-12-21)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 793 nodes · 1804 edges · 38 communities (34 shown, 4 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 85 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `c45c5e11`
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
- context.ts
- Database
- shared/src/index.ts
- AuthContext.tsx
- llm.ts
- lib/ws.ts
- useMatch.ts
- Simulator
- MatchPage.tsx
- engine.ts
- keepalive.mjs
- ai/ask.ts
- AskPanel.tsx
- services
- store.ts
- auth.ts
- realtime/ws.ts
- fanout-50.mjs
- smoke.mjs
- cricket.ts
- shared/package.json
- SlidingWindowLimiter
- app.ts
- pnpm-workspace.yaml
- sw.js
- types.ts
- buildApp
- Ball
- matches.ts
- predictions.ts

## God Nodes (most connected - your core abstractions)
1. `Store` - 60 edges
2. `buildApp()` - 33 edges
3. `Ball` - 30 edges
4. `AppContext` - 23 edges
5. `MatchState` - 23 edges
6. `LlmClient` - 22 edges
7. `Hub` - 21 edges
8. `MatchSocket` - 17 edges
9. `Simulator` - 16 edges
10. `InningsSummary` - 15 edges

## Surprising Connections (you probably didn't know these)
- `BallFeedProps` --references--> `Ball`  [EXTRACTED]
  apps/web/src/components/BallFeed.tsx → packages/shared/src/types.ts
- `AskPanelProps` --references--> `MatchState`  [EXTRACTED]
  apps/web/src/components/AskPanel.tsx → packages/shared/src/types.ts
- `AskFacts` --references--> `InningsSummary`  [EXTRACTED]
  apps/api/src/ai/ask.ts → packages/shared/src/types.ts
- `LeaderboardPanelProps` --references--> `LeaderboardEntry`  [EXTRACTED]
  apps/web/src/components/LeaderboardPanel.tsx → packages/shared/src/types.ts
- `MatchSocket` --references--> `WsMessage`  [EXTRACTED]
  apps/web/src/lib/ws.ts → packages/shared/src/types.ts

## Import Cycles
- None detected.

## Communities (38 total, 4 thin omitted)

### Community 1 - "api/package.json"
Cohesion: 0.06
Nodes (43): dependencies, @electric-sql/pglite@^0.6.3, fastify@5.12.10, @fastify/cors@11.4.3, @fastify/static@11.0.0, @krikbuzz/shared@workspace:*, pg@^8.23.1, ws@8.23.4 (+35 more)

### Community 2 - "simulator.ts"
Cohesion: 0.21
Nodes (11): InningsRow, MatchRow, DeliveryInput, parseSimState(), SimState, hashString(), mulberry32(), squadFor() (+3 more)

### Community 3 - "scripts"
Cohesion: 0.09
Nodes (22): description, devDependencies, typescript@5.9.3, engines, node, typescript, name, packageManager (+14 more)

### Community 4 - "web/package.json"
Cohesion: 0.07
Nodes (36): dependencies, @fontsource-variable/inter@^5.3.2, @fontsource-variable/jetbrains-mono@^5.3.1, @fontsource-variable/space-grotesk@^5.3.1, @krikbuzz/shared@workspace:*, react@19.3.1, react-dom@19.3.1, devDependencies (+28 more)

### Community 5 - "guards.ts"
Cohesion: 0.20
Nodes (15): AuthUser, bearerToken(), createGuards(), requireAdmin(), requireAuth(), fastify, FastifyRequest, resolveUser() (+7 more)

### Community 6 - "compilerOptions"
Cohesion: 0.06
Nodes (28): compilerOptions, lib, types, extends, include, compilerOptions, jsx, lib (+20 more)

### Community 7 - "helpers.ts"
Cohesion: 0.16
Nodes (16): BuiltApp, bearer(), disabledTestLlm, get(), login(), loginAdmin(), makeApp(), post() (+8 more)

### Community 8 - "context.ts"
Cohesion: 0.17
Nodes (13): AskService, ABUSIVE_PATTERNS, ModerationResult, ModerationService, normalize(), AppConfig, AppContext, Engine (+5 more)

### Community 9 - "Database"
Cohesion: 0.11
Nodes (4): Database, PgDatabase, PGliteDatabase, SqlExecutor

### Community 10 - "shared/src/index.ts"
Cohesion: 0.19
Nodes (11): ChatPanel(), BUCKET_HINTS, PredictPanel(), clockTime(), openOverFor(), OpenOverInfo, predictionOutcomeClass(), predictionOutcomeLabel() (+3 more)

### Community 11 - "AuthContext.tsx"
Cohesion: 0.19
Nodes (17): react-router-dom@7.18.8, App(), AppRoutes(), BrandMark(), Footer(), Header(), NotFound(), AuthContext (+9 more)

### Community 12 - "llm.ts"
Cohesion: 0.07
Nodes (28): ALL_PROVIDERS, BudgetedLlmClient, DEFAULTS, disabledClient, DURATION_MS, extractNumbers(), FallbackLlmClient, findRetryDelay() (+20 more)

### Community 13 - "lib/ws.ts"
Cohesion: 0.09
Nodes (12): bundleToView(), useMatch(), appendChat(), applyCommentary(), buildSocketUrl(), defaultSocketUrl(), MatchSocket, mergeBalls() (+4 more)

### Community 14 - "useMatch.ts"
Cohesion: 0.23
Nodes (21): PredictPanelProps, ScoreboardProps, ScorecardPanelProps, EMPTY, MatchView, MyPredictionResult, BattingStat, BowlingStat (+13 more)

### Community 16 - "MatchPage.tsx"
Cohesion: 0.13
Nodes (22): BallFeed(), BallFeedProps, deliverySummary(), labelClass(), LeaderboardPanel(), LeaderboardPanelProps, MEDALS, chipClass() (+14 more)

### Community 17 - "engine.ts"
Cohesion: 0.05
Nodes (21): CommentaryService, DISMISSAL_PHRASES, pick(), templateCommentary(), validModelCommentary(), VARIANTS, cleanOneLine(), numbersAreGrounded() (+13 more)

### Community 18 - "keepalive.mjs"
Cohesion: 0.06
Nodes (31): concurrency, cancel-in-progress, group, APP_URL, jobs, ping, name, on (+23 more)

### Community 19 - "ai/ask.ts"
Cohesion: 0.13
Nodes (17): answerIntent(), AskFacts, AskIntent, buildFacts(), count(), detectIntent(), dismissalLabel(), findPlayer() (+9 more)

### Community 20 - "AskPanel.tsx"
Cohesion: 0.17
Nodes (11): AskPanel(), ask(), submit(), toggleVoice(), AskPanelProps, getRecognitionCtor(), SpeechRecognitionCtor, SpeechRecognitionLike (+3 more)

### Community 21 - "services"
Cohesion: 0.12
Nodes (16): generateValue, key, sync, value, services, autoDeployTrigger, branch, buildCommand (+8 more)

### Community 22 - "store.ts"
Cohesion: 0.15
Nodes (11): BallRow, BattingStat, BowlingStat, ChatRow, isUniqueViolation(), mapChat(), mapPrediction(), OverScoreRow (+3 more)

### Community 23 - "auth.ts"
Cohesion: 0.21
Nodes (10): hashPassword(), verifyPassword(), seedAdmin(), mapUser(), UniqueViolationError, LoginBody, loginSchema, registerAuthRoutes() (+2 more)

### Community 24 - "realtime/ws.ts"
Cohesion: 0.14
Nodes (8): attachWebSocket(), handleConnection(), onUpgrade(), LiveClient, parseWsQuery(), rejectUpgrade(), WsHandle, WsQuery

### Community 25 - "fanout-50.mjs"
Cohesion: 0.29
Nodes (9): BASE_URL, CLIENTS, connect(), get(), LIMIT_MS, main(), post(), waitFor() (+1 more)

### Community 26 - "smoke.mjs"
Cohesion: 0.29
Nodes (9): BASE_URL, check(), main(), openSocket(), request(), results, suffix, waitFor() (+1 more)

### Community 27 - "cricket.ts"
Cohesion: 0.27
Nodes (9): mapInnings(), bucketForRuns(), bucketIndex(), formatOvers(), isLegalDelivery(), oversRemaining(), oversToBalls(), pointsForPrediction() (+1 more)

### Community 28 - "shared/package.json"
Cohesion: 0.15
Nodes (14): devDependencies, typescript@5.9.3, vitest@4.1.12, exports, typescript, vitest, name, private (+6 more)

### Community 30 - "app.ts"
Cohesion: 0.23
Nodes (5): DEMO_MATCH, config, packageRoot, openDatabase(), OpenDatabaseOptions

### Community 31 - "pnpm-workspace.yaml"
Cohesion: 0.50
Nodes (3): allowBuilds, esbuild, packages

### Community 33 - "types.ts"
Cohesion: 0.15
Nodes (9): AuthContextValue, ChatPanelProps, AuthResponse, BallsResponse, BUCKETS, InningsState, MatchListResponse, PublicUser (+1 more)

### Community 34 - "buildApp"
Cohesion: 0.20
Nodes (6): createLlm(), SummaryService, buildApp(), createBus(), registerHealthRoute(), registerSimulateRoutes()

### Community 35 - "Ball"
Cohesion: 0.33
Nodes (4): mapBall(), DeliveryOutcome, StepResult, Ball

### Community 36 - "matches.ts"
Cohesion: 0.83
Nodes (3): clamp(), parseIntParam(), registerMatchRoutes()

### Community 37 - "predictions.ts"
Cohesion: 0.67
Nodes (3): predictionSchema, registerPredictionRoutes(), isBucket()

## Knowledge Gaps
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Store` connect `Store` to `buildApp`, `Ball`, `simulator.ts`, `guards.ts`, `context.ts`, `Database`, `llm.ts`, `Simulator`, `engine.ts`, `ai/ask.ts`, `store.ts`, `auth.ts`, `realtime/ws.ts`, `cricket.ts`, `app.ts`?**
  _High betweenness centrality (0.064) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `buildApp()` (e.g. with `.stop()` and `.stop()`) actually correct?**
  _`buildApp()` has 6 INFERRED edges - model-reasoned connections that need verification._
- **Should `api/package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.05858585858585859 - nodes in this community are weakly interconnected._
- **Why does `react` connect `MatchPage.tsx` to `web/package.json`, `shared/src/index.ts`, `AuthContext.tsx`, `useMatch.ts`, `AskPanel.tsx`?**
  _High betweenness centrality (0.062) - this node is a cross-community bridge._
- **Should `scripts` be split into smaller, more focused modules?**
  _Cohesion score 0.09090909090909091 - nodes in this community are weakly interconnected._
- **Why does `Ball` connect `Ball` to `Store`, `types.ts`, `simulator.ts`, `shared/src/index.ts`, `lib/ws.ts`, `useMatch.ts`, `MatchPage.tsx`, `engine.ts`, `store.ts`?**
  _High betweenness centrality (0.042) - this node is a cross-community bridge._
- **Should `web/package.json` be split into smaller, more focused modules?**
  _Cohesion score 0.06923076923076923 - nodes in this community are weakly interconnected._
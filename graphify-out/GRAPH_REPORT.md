# Graph Report - krikbuzz  (2026-12-21)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 699 nodes · 1668 edges · 33 communities (25 shown, 8 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 83 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `0d93f0ee`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Community 0
- Community 1
- Community 2
- Community 3
- Community 4
- Community 5
- Community 6
- Community 7
- Community 8
- Community 9
- Community 10
- Community 11
- Community 12
- Community 13
- Community 14
- Community 15
- Community 16
- Community 17
- Community 18
- Community 19
- Community 20
- Community 21
- Community 22
- Community 23
- Community 24
- Community 25
- Community 26
- Community 27
- Community 28
- Community 29
- Community 30
- Community 31
- Community 32

## God Nodes (most connected - your core abstractions)
1. `Store` - 60 edges
2. `buildApp()` - 33 edges
3. `Ball` - 30 edges
4. `AppContext` - 23 edges
5. `MatchState` - 23 edges
6. `Hub` - 21 edges
7. `MatchSocket` - 17 edges
8. `LlmClient` - 17 edges
9. `Simulator` - 16 edges
10. `InningsSummary` - 15 edges

## Surprising Connections (you probably didn't know these)
- `DeliveryOutcome` --references--> `Ball`  [EXTRACTED]
  apps/api/src/game/engine.ts → packages/shared/src/types.ts
- `StepResult` --references--> `Ball`  [EXTRACTED]
  apps/api/src/game/simulator.ts → packages/shared/src/types.ts
- `BallFeedProps` --references--> `Ball`  [EXTRACTED]
  apps/web/src/components/BallFeed.tsx → packages/shared/src/types.ts
- `AskPanelProps` --references--> `MatchState`  [EXTRACTED]
  apps/web/src/components/AskPanel.tsx → packages/shared/src/types.ts
- `AskFacts` --references--> `InningsSummary`  [EXTRACTED]
  apps/api/src/ai/ask.ts → packages/shared/src/types.ts

## Import Cycles
- None detected.

## Communities (33 total, 8 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.06
Nodes (29): answerIntent(), AskFacts, AskIntent, AskService, buildFacts(), count(), detectIntent(), dismissalLabel() (+21 more)

### Community 1 - "Community 1"
Cohesion: 0.06
Nodes (41): dependencies, @electric-sql/pglite@^0.6.3, fastify@5.12.10, @fastify/cors@11.4.3, @fastify/static@11.0.0, pg@^8.23.1, ws@8.23.4, devDependencies (+33 more)

### Community 2 - "Community 2"
Cohesion: 0.09
Nodes (27): BallRow, BattingStat, BowlingStat, ChatRow, InningsRow, isUniqueViolation(), mapChat(), mapPrediction() (+19 more)

### Community 3 - "Community 3"
Cohesion: 0.06
Nodes (34): description, devDependencies, typescript@5.9.3, engines, node, typescript, name, packageManager (+26 more)

### Community 4 - "Community 4"
Cohesion: 0.08
Nodes (31): @krikbuzz/shared@workspace:*, @krikbuzz/shared, dependencies, @krikbuzz/shared@workspace:*, react@19.3.1, react-dom@19.3.1, react-router-dom@7.18.8, devDependencies (+23 more)

### Community 5 - "Community 5"
Cohesion: 0.11
Nodes (27): AuthUser, bearerToken(), createGuards(), requireAdmin(), requireAuth(), fastify, FastifyRequest, resolveUser() (+19 more)

### Community 6 - "Community 6"
Cohesion: 0.06
Nodes (28): compilerOptions, lib, types, extends, include, compilerOptions, jsx, lib (+20 more)

### Community 7 - "Community 7"
Cohesion: 0.17
Nodes (15): BuiltApp, bearer(), get(), login(), loginAdmin(), makeApp(), post(), signup() (+7 more)

### Community 8 - "Community 8"
Cohesion: 0.13
Nodes (17): ModerationService, DEMO_MATCH, AppConfig, config, packageRoot, AppContext, WsHandle, askSchema (+9 more)

### Community 9 - "Community 9"
Cohesion: 0.10
Nodes (6): Database, openDatabase(), OpenDatabaseOptions, PgDatabase, PGliteDatabase, SqlExecutor

### Community 10 - "Community 10"
Cohesion: 0.14
Nodes (18): ChatPanel(), ChatPanelProps, BUCKET_HINTS, PredictPanel(), PredictPanelProps, ApiError, apiFetch(), clockTime() (+10 more)

### Community 11 - "Community 11"
Cohesion: 0.14
Nodes (17): App(), AppRoutes(), BrandMark(), Footer(), Header(), NotFound(), AuthContext, AuthContextValue (+9 more)

### Community 12 - "Community 12"
Cohesion: 0.10
Nodes (15): createLlm(), DEFAULTS, disabledClient, extractNumbers(), LlmClient, LlmOptions, numbersAreGrounded(), Provider (+7 more)

### Community 13 - "Community 13"
Cohesion: 0.19
Nodes (14): bundleToView(), EMPTY, MyPredictionResult, useMatch(), cacheKey(), loadScorecard(), saveScorecard(), appendChat() (+6 more)

### Community 14 - "Community 14"
Cohesion: 0.27
Nodes (17): ScoreboardProps, ScorecardPanelProps, MatchView, BattingStat, BowlingStat, MatchBundle, RequestOptions, CachedScorecard (+9 more)

### Community 15 - "Community 15"
Cohesion: 0.17
Nodes (5): SummaryService, buildApp(), Engine, Simulator, registerSimulateRoutes()

### Community 16 - "Community 16"
Cohesion: 0.16
Nodes (14): LeaderboardPanel(), LeaderboardPanelProps, MEDALS, ScorecardPanel(), TabItem, Tabs(), TabsProps, ballAnnouncement() (+6 more)

### Community 17 - "Community 17"
Cohesion: 0.16
Nodes (6): Bus, MemoryBus, MessageHandler, SLOW_CLIENT_BUFFER_BYTES, MatchSocketOptions, WsMessage

### Community 20 - "Community 20"
Cohesion: 0.20
Nodes (11): AnswerItem, AskPanel(), ask(), submit(), toggleVoice(), AskPanelProps, getRecognitionCtor(), SpeechRecognitionCtor (+3 more)

### Community 21 - "Community 21"
Cohesion: 0.26
Nodes (6): CommentaryService, DISMISSAL_PHRASES, pick(), templateCommentary(), validModelCommentary(), VARIANTS

### Community 23 - "Community 23"
Cohesion: 0.31
Nodes (9): BallFeed(), BallFeedProps, deliverySummary(), labelClass(), chipClass(), Scoreboard(), chaseText(), formatDecimal() (+1 more)

### Community 24 - "Community 24"
Cohesion: 0.27
Nodes (6): attachWebSocket(), handleConnection(), onUpgrade(), parseWsQuery(), rejectUpgrade(), WsQuery

### Community 25 - "Community 25"
Cohesion: 0.29
Nodes (9): BASE_URL, CLIENTS, connect(), get(), LIMIT_MS, main(), post(), waitFor() (+1 more)

### Community 26 - "Community 26"
Cohesion: 0.29
Nodes (9): BASE_URL, check(), main(), openSocket(), request(), results, suffix, waitFor() (+1 more)

### Community 31 - "Community 31"
Cohesion: 0.50
Nodes (3): allowBuilds, esbuild, packages

## Knowledge Gaps
- **8 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `typescript` connect `Community 3` to `Community 1`, `Community 4`?**
  _High betweenness centrality (0.105) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `buildApp()` (e.g. with `.stop()` and `.stop()`) actually correct?**
  _`buildApp()` has 6 INFERRED edges - model-reasoned connections that need verification._
- **Should `Community 0` be split into smaller, more focused modules?**
  _Cohesion score 0.0645933014354067 - nodes in this community are weakly interconnected._
- **Why does `Store` connect `Community 0` to `Community 2`, `Community 5`, `Community 8`, `Community 9`, `Community 12`, `Community 15`, `Community 21`, `Community 24`?**
  _High betweenness centrality (0.083) - this node is a cross-community bridge._
- **Should `Community 1` be split into smaller, more focused modules?**
  _Cohesion score 0.059800664451827246 - nodes in this community are weakly interconnected._
- **Why does `react` connect `Community 16` to `Community 4`, `Community 10`, `Community 11`, `Community 13`, `Community 20`?**
  _High betweenness centrality (0.065) - this node is a cross-community bridge._
- **Should `Community 2` be split into smaller, more focused modules?**
  _Cohesion score 0.0858974358974359 - nodes in this community are weakly interconnected._
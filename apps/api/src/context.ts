import type { AskService } from "./ai/ask.js";
import type { CommentaryService } from "./ai/commentary.js";
import type { LlmClient } from "./ai/llm.js";
import type { ModerationService } from "./ai/moderation.js";
import type { SummaryService } from "./ai/summary.js";
import type { createGuards } from "./auth/guards.js";
import type { AppConfig } from "./config.js";
import type { Store } from "./db/store.js";
import type { Engine } from "./game/engine.js";
import type { Simulator } from "./game/simulator.js";
import type { PushService } from "./push/push.js";
import type { Bus } from "./realtime/bus.js";
import type { Hub } from "./realtime/hub.js";
import type { RateLimiter } from "./realtime/rate-limit.js";

export interface AppContext {
  config: AppConfig;
  store: Store;
  hub: Hub;
  bus: Bus;
  llm: LlmClient;
  engine: Engine;
  simulator: Simulator;
  commentary: CommentaryService;
  summaries: SummaryService;
  moderation: ModerationService;
  ask: AskService;
  push: PushService;
  guards: ReturnType<typeof createGuards>;
  chatLimiter: RateLimiter;
}

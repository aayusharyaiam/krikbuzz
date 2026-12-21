import type { AppConfig } from "../config.js";

export interface LlmOptions {
  maxTokens?: number;
  temperature?: number;
  /**
   * Routine calls (per-ball commentary, innings summaries) are rationed so
   * free-tier quota stays available for interactive Ask and moderation.
   */
  background?: boolean;
}

export interface LlmClient {
  readonly enabled: boolean;
  readonly provider: string;
  readonly model: string;
  complete(system: string, user: string, options?: LlmOptions): Promise<string | null>;
}

type Provider = "groq" | "gemini" | "openrouter" | "openai";

export interface ResolvedProvider {
  provider: Provider;
  key: string;
  model: string;
  baseUrl: string;
}

const ALL_PROVIDERS: Provider[] = ["groq", "gemini", "openrouter", "openai"];

const DEFAULTS: Record<Provider, { model: string; baseUrl: string }> = {
  // Free-tier current model IDs (verified Dec 2026). Override per provider
  // with GROQ_MODEL / GEMINI_MODEL / OPENROUTER_MODEL / OPENAI_MODEL.
  groq: { model: "openai/gpt-oss-20b", baseUrl: "https://api.groq.com/openai/v1" },
  gemini: { model: "gemini-3.5-flash-lite", baseUrl: "https://generativelanguage.googleapis.com/v1beta" },
  openrouter: { model: "google/gemma-4-31b-it:free", baseUrl: "https://openrouter.ai/api/v1" },
  openai: { model: "gpt-4o-mini", baseUrl: "https://api.openai.com/v1" },
};

function parseProviderList(raw: string): Provider[] {
  const seen = new Set<Provider>();
  const out: Provider[] = [];
  for (const part of raw.split(/[\s,]+/)) {
    const value = part.trim().toLowerCase() as Provider;
    if (!ALL_PROVIDERS.includes(value) || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function keyFor(cfg: AppConfig["llm"], provider: Provider): string {
  switch (provider) {
    case "groq":
      return cfg.groqKey;
    case "gemini":
      return cfg.geminiKey;
    case "openrouter":
      return cfg.openrouterKey;
    case "openai":
      return cfg.openaiKey;
  }
}

/**
 * Resolve the ordered list of configured providers. `LLM_PROVIDERS` is an
 * explicit comma-separated order/subset; otherwise the preferred
 * `LLM_PROVIDER` comes first and every other configured provider is an
 * automatic fallback. A single `LLM_MODEL` override applies to the first
 * configured provider only so it cannot break the fallback provider's model.
 */
export function resolveProviders(cfg: AppConfig["llm"]): ResolvedProvider[] {
  const explicitList = parseProviderList(cfg.providers);
  const preferred = parseProviderList(cfg.provider);
  let order: Provider[];
  if (explicitList.length > 0) {
    order = explicitList;
  } else if (preferred.length > 0) {
    order = [...preferred, ...ALL_PROVIDERS.filter((provider) => !preferred.includes(provider))];
  } else {
    order = [...ALL_PROVIDERS];
  }

  const configured = order.filter((provider) => keyFor(cfg, provider).length > 0);
  return configured.map((provider, index) => {
    const defaults = DEFAULTS[provider];
    const modelOverride = cfg.models?.[provider] ?? "";
    const model = modelOverride || (index === 0 && cfg.model ? cfg.model : "") || defaults.model;
    return {
      provider,
      key: keyFor(cfg, provider),
      model,
      baseUrl: provider === "openai" && cfg.openaiBaseUrl ? cfg.openaiBaseUrl : defaults.baseUrl,
    };
  });
}

const DURATION_MS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };

/** Parse durations like "907ms", "4.5s", "2m" or "3h21m36s" into milliseconds. */
export function parseDurationMs(value: string): number | null {
  const raw = value.trim();
  if (!raw) return null;
  const re = /\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h)/iy;
  let index = 0;
  let total = 0;
  let matched = false;
  for (;;) {
    re.lastIndex = index;
    const match = re.exec(raw);
    if (!match) break;
    matched = true;
    total += Number(match[1]) * DURATION_MS[match[2]!.toLowerCase()]!;
    index = re.lastIndex;
  }
  if (!matched || raw.slice(index).trim().length > 0) return null;
  return Math.round(total);
}

/** Parse Retry-After (seconds, duration or HTTP date) into milliseconds. */
export function parseRetryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const raw = value.trim();
  if (!raw) return null;
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Math.round(Number(raw) * 1000);
  const duration = parseDurationMs(raw);
  if (duration !== null) return duration;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

function findRetryDelay(value: unknown): unknown {
  if (!value || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findRetryDelay(item);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (record.retryDelay !== undefined) return record.retryDelay;
  for (const child of Object.values(record)) {
    const found = findRetryDelay(child);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Extract a retry hint from a provider error body (Groq prose, Gemini retryDelay). */
export function parseRetryHintFromBody(body: string): number | null {
  try {
    const parsed = JSON.parse(body) as unknown;
    const delay = findRetryDelay(parsed);
    if (typeof delay === "number" && Number.isFinite(delay)) return Math.round(delay * 1000);
    if (typeof delay === "string") {
      const parsedDelay = parseDurationMs(delay);
      if (parsedDelay !== null) return parsedDelay;
    }
  } catch {
    // Plain-text body; fall through to the regex below.
  }
  const prose =
    /try again in\s+(\d+(?:\.\d+)?\s*(?:ms|s|m|h)(?:\s*\d+(?:\.\d+)?\s*(?:ms|s|m|h))*)/i.exec(
      body,
    );
  return prose ? parseDurationMs(prose[1]!) : null;
}

function retryAfterFromResponse(headers: Headers, body: string): number | null {
  const header = parseRetryAfterMs(headers.get("retry-after"));
  if (header !== null) return header;
  const bodyHint = parseRetryHintFromBody(body);
  if (bodyHint !== null) return bodyHint;

  const tokensReset = headers.get("x-ratelimit-reset-tokens");
  const requestsReset = headers.get("x-ratelimit-reset-requests");
  const tokensMs = tokensReset ? parseRetryAfterMs(tokensReset) : null;
  const requestsMs = requestsReset ? parseRetryAfterMs(requestsReset) : null;
  const lower = body.toLowerCase();
  if (lower.includes("token")) return tokensMs ?? requestsMs;
  if (lower.includes("request")) return requestsMs ?? tokensMs;
  if (tokensMs !== null && requestsMs !== null) return Math.min(tokensMs, requestsMs);
  return tokensMs ?? requestsMs;
}

class ProviderHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = "ProviderHttpError";
  }
}

export interface HttpLlmClientOptions {
  timeoutMs?: number;
  cooldownMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const MAX_COOLDOWN_MS = 30 * 60_000;
/** Keep the fallback quiet when every provider is exhausted. */
export const MIN_COOLDOWN_MS = 1000;

/**
 * One provider adapter. Failures (including HTTP 429 rate limits) never throw
 * to callers: they return null after placing this provider in cooldown so the
 * FallbackLlmClient can try the next provider (or a grounded template). A
 * Retry-After header is honoured when present.
 */
export class HttpLlmClient implements LlmClient {
  readonly enabled = true;
  readonly provider: Provider;
  readonly model: string;
  private readonly timeoutMs: number;
  private readonly cooldownMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private cooldownUntil = 0;
  private lastErrorLog = 0;

  constructor(
    private readonly resolved: ResolvedProvider,
    options: HttpLlmClientOptions = {},
  ) {
    this.provider = resolved.provider;
    this.model = resolved.model;
    this.timeoutMs = options.timeoutMs ?? 4500;
    this.cooldownMs = Math.max(MIN_COOLDOWN_MS, options.cooldownMs ?? 60_000);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
  }

  private logFailure(message: string): void {
    const now = Date.now();
    if (now - this.lastErrorLog < 30_000) return;
    this.lastErrorLog = now;
    const safe = message.replace(/key=[^&\s]+/gi, "key=***");
    console.warn(`[llm:${this.provider}] ${safe}`);
  }

  private setCooldown(ms: number): void {
    const duration = Math.min(Math.max(ms, MIN_COOLDOWN_MS), MAX_COOLDOWN_MS);
    this.cooldownUntil = Math.max(this.cooldownUntil, this.now() + duration);
  }

  async complete(system: string, user: string, options: LlmOptions = {}): Promise<string | null> {
    if (this.now() < this.cooldownUntil) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    try {
      if (this.resolved.provider === "gemini") {
        return await this.gemini(system, user, options, controller.signal);
      }
      return await this.openAiCompatible(system, user, options, controller.signal);
    } catch (error) {
      if (error instanceof ProviderHttpError) {
        // 429s carry the provider's own reset hint; other errors use the
        // configured cooldown so a broken provider is skipped quickly.
        if (error.status === 429) {
          this.setCooldown(error.retryAfterMs ?? this.cooldownMs);
        } else if (error.status >= 500) {
          this.setCooldown(Math.min(this.cooldownMs, 10_000));
        } else {
          this.setCooldown(this.cooldownMs);
        }
        this.logFailure(error.message);
      } else {
        // Network error or timeout: brief cooldown, then try again later.
        this.setCooldown(Math.min(this.cooldownMs, 10_000));
        this.logFailure(error instanceof Error ? error.message : String(error));
      }
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async openAiCompatible(
    system: string,
    user: string,
    options: LlmOptions,
    signal: AbortSignal,
  ): Promise<string | null> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      authorization: `Bearer ${this.resolved.key}`,
    };
    if (this.resolved.provider === "openrouter") {
      headers["http-referer"] = "https://krikbuzz.live";
      headers["x-title"] = "Krikbuzz Live";
    }
    const reasoningModel =
      this.resolved.provider === "groq" && /gpt-oss/i.test(this.resolved.model);
    const body: Record<string, unknown> = {
      model: this.resolved.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: options.temperature ?? 0.4,
      max_tokens: options.maxTokens ?? 160,
    };
    if (reasoningModel) {
      // gpt-oss spends completion tokens on hidden reasoning. Low effort plus
      // a floor leaves room for the actual one-line / label answer without
      // truncating mid-sentence.
      body.reasoning_effort = "low";
      body.max_tokens = Math.max(Number(options.maxTokens ?? 160), 256);
    }
    const response = await this.fetchImpl(`${this.resolved.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      const body = await response.text();
      throw new ProviderHttpError(
        response.status,
        `HTTP ${response.status}: ${body.slice(0, 200)}`,
        retryAfterFromResponse(response.headers, body),
      );
    }
    const data = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  }

  private async gemini(
    system: string,
    user: string,
    options: LlmOptions,
    signal: AbortSignal,
  ): Promise<string | null> {
    const response = await this.fetchImpl(
      `${this.resolved.baseUrl}/models/${encodeURIComponent(this.resolved.model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": this.resolved.key,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: {
            temperature: options.temperature ?? 0.4,
            maxOutputTokens: Math.max(options.maxTokens ?? 160, 32),
          },
        }),
        signal,
      },
    );
    if (!response.ok) {
      const body = await response.text();
      throw new ProviderHttpError(
        response.status,
        `HTTP ${response.status}: ${body.slice(0, 200)}`,
        retryAfterFromResponse(response.headers, body),
      );
    }
    const data = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  }
}

/**
 * Tries configured providers in order. Returning null/failing over keeps every
 * caller's existing "grounded template fallback" behaviour intact.
 */
export class FallbackLlmClient implements LlmClient {
  readonly enabled = true;
  readonly provider: string;
  readonly model: string;

  constructor(private readonly clients: LlmClient[]) {
    if (clients.length === 0) throw new Error("FallbackLlmClient requires at least one client");
    this.provider = clients.map((client) => client.provider).join("+");
    this.model = clients.map((client) => client.model).join("+");
  }

  async complete(system: string, user: string, options?: LlmOptions): Promise<string | null> {
    for (const client of this.clients) {
      if (!client.enabled) continue;
      const result = await client.complete(system, user, options);
      if (result && result.trim().length > 0) return result;
    }
    return null;
  }
}

/**
 * Rations routine background calls (per-ball commentary, summaries) to at most
 * one per `minBackgroundIntervalMs`, returning null in between so callers use
 * their grounded templates. Interactive calls (Ask, moderation) are never
 * rationed here. This keeps free-tier quota for the features users trigger.
 */
export class BudgetedLlmClient implements LlmClient {
  readonly enabled: boolean;
  readonly provider: string;
  readonly model: string;
  private lastBackgroundAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly inner: LlmClient,
    private readonly minBackgroundIntervalMs: number,
    private readonly now: () => number = Date.now,
  ) {
    this.enabled = inner.enabled;
    this.provider = inner.provider;
    this.model = inner.model;
  }

  async complete(system: string, user: string, options: LlmOptions = {}): Promise<string | null> {
    if (!this.inner.enabled) return null;
    if (options.background && this.minBackgroundIntervalMs > 0) {
      const current = this.now();
      if (current - this.lastBackgroundAt < this.minBackgroundIntervalMs) return null;
      this.lastBackgroundAt = current;
    }
    return this.inner.complete(system, user, options);
  }
}

const disabledClient: LlmClient = {
  enabled: false,
  provider: "template",
  model: "grounded-template-v1",
  async complete() {
    return null;
  },
};

export function createLlm(cfg: AppConfig["llm"]): LlmClient {
  const resolved = resolveProviders(cfg);
  if (resolved.length === 0) {
    return disabledClient;
  }
  const clients = resolved.map(
    (provider) =>
      new HttpLlmClient(provider, { timeoutMs: cfg.timeoutMs, cooldownMs: cfg.cooldownMs }),
  );
  const base = clients.length === 1 ? clients[0]! : new FallbackLlmClient(clients);
  const interval = Math.max(0, cfg.backgroundIntervalMs ?? 0);
  return interval > 0 ? new BudgetedLlmClient(base, interval) : base;
}

/** Every numeric token in a string, used to verify model output against facts. */
export function extractNumbers(text: string): string[] {
  return text.match(/\d+(?:\.\d+)?/g) ?? [];
}

/** True when every number the model wrote exists in the grounded facts. */
export function numbersAreGrounded(text: string, facts: unknown): boolean {
  const serialized = JSON.stringify(facts);
  const allowed = new Set(extractNumbers(serialized));
  return extractNumbers(text).every((number) => allowed.has(number));
}

/** Remove formatting noise from a one-line model response. */
export function cleanOneLine(text: string | null): string | null {
  if (!text) return null;
  const cleaned = text
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

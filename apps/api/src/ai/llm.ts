import type { AppConfig } from "../config.js";

export interface LlmOptions {
  maxTokens?: number;
  temperature?: number;
}

export interface LlmClient {
  readonly enabled: boolean;
  readonly provider: string;
  readonly model: string;
  complete(system: string, user: string, options?: LlmOptions): Promise<string | null>;
}

type Provider = "groq" | "openrouter" | "gemini" | "openai";

interface ResolvedProvider {
  provider: Provider;
  key: string;
  model: string;
  baseUrl: string;
}

const DEFAULTS: Record<Provider, { model: string; baseUrl: string }> = {
  // Free-tier current model IDs (verified Dec 2026). Override with LLM_MODEL.
  groq: { model: "openai/gpt-oss-20b", baseUrl: "https://api.groq.com/openai/v1" },
  openrouter: { model: "google/gemma-4-31b-it:free", baseUrl: "https://openrouter.ai/api/v1" },
  openai: { model: "gpt-4o-mini", baseUrl: "https://api.openai.com/v1" },
  gemini: { model: "gemini-3.5-flash-lite", baseUrl: "https://generativelanguage.googleapis.com/v1beta" },
};

function resolveProvider(cfg: AppConfig["llm"]): ResolvedProvider | null {
  const candidates: { provider: Provider; key: string }[] = [
    { provider: "groq", key: cfg.groqKey },
    { provider: "openrouter", key: cfg.openrouterKey },
    { provider: "gemini", key: cfg.geminiKey },
    { provider: "openai", key: cfg.openaiKey },
  ];
  const explicit = cfg.provider as Provider | "";
  const match = explicit ? candidates.find((candidate) => candidate.provider === explicit) : undefined;
  const chosen = match ?? candidates.find((candidate) => candidate.key.length > 0);
  if (!chosen || !chosen.key) return null;
  const defaults = DEFAULTS[chosen.provider];
  return {
    provider: chosen.provider,
    key: chosen.key,
    model: cfg.model || defaults.model,
    baseUrl: chosen.provider === "openai" && cfg.openaiBaseUrl ? cfg.openaiBaseUrl : defaults.baseUrl,
  };
}

class HttpLlmClient implements LlmClient {
  readonly enabled = true;
  private lastErrorLog = 0;

  constructor(
    readonly provider: string,
    readonly model: string,
    private readonly resolved: ResolvedProvider,
    private readonly timeoutMs: number,
  ) {}

  private logFailure(message: string): void {
    const now = Date.now();
    if (now - this.lastErrorLog < 30_000) return;
    this.lastErrorLog = now;
    console.warn(`[llm:${this.provider}] ${message}`);
  }

  async complete(system: string, user: string, options: LlmOptions = {}): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    try {
      if (this.resolved.provider === "gemini") {
        return await this.gemini(system, user, options, controller.signal);
      }
      return await this.openAiCompatible(system, user, options, controller.signal);
    } catch (error) {
      this.logFailure(error instanceof Error ? error.message : String(error));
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
    const response = await fetch(`${this.resolved.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: this.resolved.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature: options.temperature ?? 0.4,
        max_tokens: options.maxTokens ?? 160,
      }),
      signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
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
    const response = await fetch(
      `${this.resolved.baseUrl}/models/${encodeURIComponent(this.resolved.model)}:generateContent?key=${encodeURIComponent(this.resolved.key)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: {
            temperature: options.temperature ?? 0.4,
            maxOutputTokens: options.maxTokens ?? 160,
          },
        }),
        signal,
      },
    );
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
    }
    const data = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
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
  const resolved = resolveProvider(cfg);
  if (!resolved) {
    return disabledClient;
  }
  return new HttpLlmClient(resolved.provider, resolved.model, resolved, cfg.timeoutMs);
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

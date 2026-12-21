import { describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config.js";
import {
  BudgetedLlmClient,
  createLlm,
  FallbackLlmClient,
  HttpLlmClient,
  parseDurationMs,
  parseRetryAfterMs,
  parseRetryHintFromBody,
  resolveProviders,
  type LlmClient,
  type LlmOptions,
  type ResolvedProvider,
} from "../src/ai/llm.js";

function llmConfig(overrides: Partial<AppConfig["llm"]> = {}): AppConfig["llm"] {
  return {
    provider: "",
    providers: "",
    model: "",
    models: { groq: "", gemini: "", openrouter: "", openai: "" },
    timeoutMs: 500,
    cooldownMs: 60_000,
    backgroundIntervalMs: 0,
    groqKey: "",
    openrouterKey: "",
    geminiKey: "",
    openaiKey: "",
    openaiBaseUrl: "",
    ...overrides,
  };
}

function resolved(provider: ResolvedProvider["provider"], model: string): ResolvedProvider {
  return {
    provider,
    model,
    key: "test-key",
    baseUrl: provider === "groq" ? "https://api.groq.com/openai/v1" : "https://gemini.test/v1beta",
  };
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function openAiContent(content: string): Response {
  return jsonResponse(200, { choices: [{ message: { content } }] });
}

function geminiContent(text: string): Response {
  return jsonResponse(200, { candidates: [{ content: { parts: [{ text }] } }] });
}

describe("LLM provider resolution and quota handling", () => {
  it("uses template mode when no keys are configured", () => {
    const cfg = llmConfig();
    expect(resolveProviders(cfg)).toEqual([]);
    const llm = createLlm(cfg);
    expect(llm.enabled).toBe(false);
    expect(llm.provider).toBe("template");
  });

  it("orders multiple configured providers and appends fallbacks", () => {
    const both = llmConfig({ provider: "gemini", groqKey: "g", geminiKey: "m" });
    expect(resolveProviders(both).map((p) => p.provider)).toEqual(["gemini", "groq"]);

    const automatic = llmConfig({ groqKey: "g", geminiKey: "m" });
    expect(resolveProviders(automatic).map((p) => p.provider)).toEqual(["groq", "gemini"]);

    const explicit = llmConfig({
      providers: "gemini,groq",
      groqKey: "g",
      geminiKey: "m",
      openrouterKey: "o",
    });
    expect(resolveProviders(explicit).map((p) => p.provider)).toEqual(["gemini", "groq"]);
  });

  it("applies per-provider models and keeps a single LLM_MODEL override on the primary only", () => {
    const single = llmConfig({ provider: "groq", model: "custom-groq", groqKey: "g" });
    expect(resolveProviders(single)[0]!.model).toBe("custom-groq");

    const multi = llmConfig({
      model: "custom-primary",
      groqKey: "g",
      geminiKey: "m",
    });
    const models = resolveProviders(multi).map((p) => [p.provider, p.model]);
    expect(models).toEqual([
      ["groq", "custom-primary"],
      ["gemini", "gemini-3.5-flash-lite"],
    ]);

    const perProvider = llmConfig({
      providers: "groq,gemini",
      model: "ignored-for-secondary",
      models: { groq: "g-model", gemini: "m-model", openrouter: "", openai: "" },
      groqKey: "g",
      geminiKey: "m",
    });
    expect(resolveProviders(perProvider).map((p) => p.model)).toEqual(["g-model", "m-model"]);
  });

  it("creates a fallback client for multiple providers", () => {
    const llm = createLlm(llmConfig({ groqKey: "g", geminiKey: "m" }));
    expect(llm.enabled).toBe(true);
    expect(llm).toBeInstanceOf(FallbackLlmClient);
    expect(llm.provider).toBe("groq+gemini");
    expect(llm.model).toBe("openai/gpt-oss-20b+gemini-3.5-flash-lite");
  });

  it("parses Retry-After seconds, durations and HTTP dates", () => {
    expect(parseRetryAfterMs("2")).toBe(2000);
    expect(parseRetryAfterMs("1.5s")).toBe(1500);
    expect(parseRetryAfterMs("500ms")).toBe(500);
    expect(parseRetryAfterMs("2m")).toBe(120_000);
    expect(parseRetryAfterMs(null)).toBeNull();
    expect(parseRetryAfterMs("not-a-date")).toBeNull();
    const future = new Date(Date.now() + 5000).toUTCString();
    const parsed = parseRetryAfterMs(future);
    expect(parsed).not.toBeNull();
    expect(parsed!).toBeGreaterThan(0);
    expect(parsed!).toBeLessThanOrEqual(5000);
  });

  it("parses compound rate-limit reset durations and provider retry hints", () => {
    expect(parseDurationMs("907ms")).toBe(907);
    expect(parseDurationMs("3h21m36s")).toBe(3 * 3_600_000 + 21 * 60_000 + 36_000);
    expect(parseDurationMs("1.5s")).toBe(1500);
    expect(parseDurationMs("garbage")).toBeNull();

    expect(
      parseRetryHintFromBody(
        "Rate limit reached on tokens per minute (TPM). Please try again in 4.5s. Visit docs.",
      ),
    ).toBe(4500);
    expect(
      parseRetryHintFromBody(
        JSON.stringify({ error: { details: [{ retryDelay: "37s" }] } }),
      ),
    ).toBe(37_000);
    expect(parseRetryHintFromBody("no hint here")).toBeNull();
  });

  it("uses provider error-body hints when a 429 has no Retry-After header", async () => {
    let clock = 1_000_000;
    let calls = 0;
    const client = new HttpLlmClient(resolved("groq", "openai/gpt-oss-20b"), {
      now: () => clock,
      fetchImpl: (async () => {
        calls += 1;
        if (calls === 1) {
          return jsonResponse(429, {
            error: {
              message:
                "Rate limit reached for tokens per minute (TPM). Please try again in 1.5s.",
            },
          });
        }
        return openAiContent("ok");
      }) as typeof fetch,
    });

    expect(await client.complete("system", "user")).toBeNull();
    clock += 1499;
    expect(await client.complete("system", "user")).toBeNull();
    expect(calls).toBe(1);
    clock += 2;
    expect(await client.complete("system", "user")).toBe("ok");
    expect(calls).toBe(2);
  });

  it("parses Gemini retryDelay hints from a 429 body", async () => {
    let clock = 1_000_000;
    let calls = 0;
    const client = new HttpLlmClient(resolved("gemini", "gemini-3.5-flash-lite"), {
      now: () => clock,
      fetchImpl: (async () => {
        calls += 1;
        if (calls === 1) {
          return jsonResponse(429, {
            error: { code: 429, details: [{ retryDelay: "5s" }] },
          });
        }
        return geminiContent("ok");
      }) as typeof fetch,
    });

    expect(await client.complete("system", "user")).toBeNull();
    clock += 4999;
    expect(await client.complete("system", "user")).toBeNull();
    expect(calls).toBe(1);
    clock += 2;
    expect(await client.complete("system", "user")).toBe("ok");
    expect(calls).toBe(2);
  });

  it("rations background calls while leaving interactive calls untouched", async () => {
    let clock = 1_000_000;
    const calls: Array<{ user: string; background?: boolean }> = [];
    const inner: LlmClient = {
      enabled: true,
      provider: "fake",
      model: "fake-1",
      async complete(_system: string, user: string, options?: LlmOptions) {
        calls.push({ user, background: options?.background });
        return `reply:${user}`;
      },
    };
    const budgeted = new BudgetedLlmClient(inner, 30_000, () => clock);

    // First background call is allowed immediately.
    expect(await budgeted.complete("s", "ball-1", { background: true })).toBe("reply:ball-1");
    clock += 10_000;
    // Second background call inside the interval is skipped (caller uses templates).
    expect(await budgeted.complete("s", "ball-2", { background: true })).toBeNull();
    // Interactive calls are never rationed.
    expect(await budgeted.complete("s", "ask-1")).toBe("reply:ask-1");
    expect(await budgeted.complete("s", "chat-1")).toBe("reply:chat-1");
    expect(calls.map((call) => call.user)).toEqual(["ball-1", "ask-1", "chat-1"]);

    clock += 20_001;
    expect(await budgeted.complete("s", "ball-3", { background: true })).toBe("reply:ball-3");
  });

  it("wraps the provider chain in the background budget when configured", async () => {
    const llm = createLlm(
      llmConfig({ groqKey: "g", geminiKey: "m", backgroundIntervalMs: 120_000 }),
    );
    expect(llm).toBeInstanceOf(BudgetedLlmClient);
    expect(llm.provider).toBe("groq+gemini");
  });

  it("cools down a rate-limited provider, honours Retry-After, and retries after expiry", async () => {
    let clock = 1_000_000;
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse(429, { error: "rate limited" }, { "retry-after": "2" });
      }
      return openAiContent("recovered");
    }) as typeof fetch;

    const client = new HttpLlmClient(resolved("groq", "openai/gpt-oss-20b"), {
      fetchImpl,
      now: () => clock,
      cooldownMs: 60_000,
    });

    expect(await client.complete("system", "user")).toBeNull();
    expect(calls).toBe(1);

    // During the 2 s Retry-After window the provider is skipped entirely.
    clock += 1999;
    expect(await client.complete("system", "user")).toBeNull();
    expect(calls).toBe(1);

    clock += 2;
    expect(await client.complete("system", "user")).toBe("recovered");
    expect(calls).toBe(2);
  });

  it("fails over from a rate-limited primary to the secondary provider", async () => {
    let clock = 1_000_000;
    let groqCalls = 0;
    let geminiCalls = 0;
    const groq = new HttpLlmClient(resolved("groq", "openai/gpt-oss-20b"), {
      now: () => clock,
      fetchImpl: (async () => {
        groqCalls += 1;
        return jsonResponse(429, { error: "rate limited" }, { "retry-after": "60" });
      }) as typeof fetch,
    });
    const gemini = new HttpLlmClient(resolved("gemini", "gemini-3.5-flash-lite"), {
      now: () => clock,
      fetchImpl: (async () => {
        geminiCalls += 1;
        return geminiContent("gemini answer");
      }) as typeof fetch,
    });
    const llm = new FallbackLlmClient([groq, gemini]);

    expect(await llm.complete("system", "user")).toBe("gemini answer");
    expect(groqCalls).toBe(1);
    expect(geminiCalls).toBe(1);

    // Second call skips the cooled-down primary.
    expect(await llm.complete("system", "user")).toBe("gemini answer");
    expect(groqCalls).toBe(1);
    expect(geminiCalls).toBe(2);
  });

  it("sends lower reasoning effort and enough tokens for Groq gpt-oss models", async () => {
    let sentBody: Record<string, unknown> | null = null;
    const client = new HttpLlmClient(resolved("groq", "openai/gpt-oss-20b"), {
      fetchImpl: (async (_url: unknown, init?: RequestInit) => {
        sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return openAiContent("SAFE");
      }) as typeof fetch,
    });

    expect(await client.complete("moderator", "hello", { maxTokens: 5 })).toBe("SAFE");
    expect(sentBody).toMatchObject({
      model: "openai/gpt-oss-20b",
      reasoning_effort: "low",
      max_tokens: 256,
    });
  });

  it("sends the Gemini key in a header, not the URL", async () => {
    let seenUrl = "";
    let seenKey: string | null = null;
    const client = new HttpLlmClient(resolved("gemini", "gemini-3.5-flash-lite"), {
      fetchImpl: (async (url: unknown, init?: RequestInit) => {
        seenUrl = String(url);
        seenKey = new Headers(init?.headers).get("x-goog-api-key");
        return geminiContent("ok");
      }) as typeof fetch,
    });

    expect(await client.complete("system", "user")).toBe("ok");
    expect(seenUrl).not.toContain("key=");
    expect(seenKey).toBe("test-key");
  });

  it("returns null when every provider fails so callers use templates", async () => {
    const fail = async () => jsonResponse(500, { error: "down" });
    const first = new HttpLlmClient(resolved("groq", "openai/gpt-oss-20b"), {
      fetchImpl: fail as typeof fetch,
    });
    const second = new HttpLlmClient(resolved("gemini", "gemini-3.5-flash-lite"), {
      fetchImpl: fail as typeof fetch,
    });
    const llm = new FallbackLlmClient([first, second]);
    expect(await llm.complete("system", "user")).toBeNull();
  });
});

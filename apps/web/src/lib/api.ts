import type {
  AskResponse,
  AuthResponse,
  Ball,
  Bucket,
  ChatMessage,
  InningsCard,
  InningsSummary,
  LeaderboardEntry,
  MatchState,
  Prediction,
  PublicUser,
} from "@krikbuzz/shared";

export interface MatchBundle {
  state: MatchState;
  recentBalls: Ball[];
  leaderboard: LeaderboardEntry[];
  chat: ChatMessage[];
  summaries: InningsSummary[];
  myPredictions: Prediction[];
  /** One card per innings that has started. */
  scorecard: InningsCard[];
  serverTime: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly retryAfterMs: number | undefined;

  constructor(status: number, message: string, code?: string, retryAfterMs?: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface RequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
  token?: string | null;
  signal?: AbortSignal;
  /** Override base URL (defaults to same-origin, proxied by Vite in dev). */
  baseUrl?: string;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, token, signal, baseUrl = "" } = options;
  const headers: Record<string, string> = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if ((error as { name?: string }).name === "AbortError") throw error;
    throw new ApiError(0, "Cannot reach the Krikbuzz server. Check your connection and try again.");
  }

  let data: unknown = null;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const payload = (data ?? {}) as { error?: string; code?: string; retryAfterMs?: number };
    const retryAfterHeader = response.headers.get("retry-after");
    const retryAfterMs =
      typeof payload.retryAfterMs === "number"
        ? payload.retryAfterMs
        : retryAfterHeader
          ? Number(retryAfterHeader) * 1000
          : undefined;
    throw new ApiError(
      response.status,
      payload.error ?? `Request failed (${response.status})`,
      payload.code,
      Number.isFinite(retryAfterMs) ? retryAfterMs : undefined,
    );
  }

  return data as T;
}

export const api = {
  signup(input: { email: string; password: string; name: string }): Promise<AuthResponse> {
    return apiFetch<AuthResponse>("/api/auth/signup", { method: "POST", body: input });
  },
  login(input: { email: string; password: string }): Promise<AuthResponse> {
    return apiFetch<AuthResponse>("/api/auth/login", { method: "POST", body: input });
  },
  me(token: string, signal?: AbortSignal): Promise<{ user: PublicUser }> {
    return apiFetch<{ user: PublicUser }>("/api/auth/me", { token, signal });
  },
  matches(): Promise<{ matches: MatchState[] }> {
    return apiFetch<{ matches: MatchState[] }>("/api/matches");
  },
  state(matchId: string, token?: string | null, signal?: AbortSignal): Promise<MatchBundle> {
    return apiFetch<MatchBundle>(`/api/matches/${encodeURIComponent(matchId)}/state`, { token, signal });
  },
  balls(matchId: string, since: number): Promise<{ balls: Ball[]; latestSeq: number }> {
    return apiFetch(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`);
  },
  leaderboard(matchId: string): Promise<{ leaderboard: LeaderboardEntry[]; entries: LeaderboardEntry[] }> {
    return apiFetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`);
  },
  myPredictions(matchId: string, token: string, innings?: number): Promise<{ predictions: Prediction[] }> {
    const query = innings === undefined ? "" : `?innings=${innings}`;
    return apiFetch(`/api/matches/${encodeURIComponent(matchId)}/predictions/me${query}`, { token });
  },
  predict(
    matchId: string,
    token: string,
    input: { innings: number; over: number; bucket: Bucket },
  ): Promise<{ prediction: Prediction }> {
    return apiFetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
      method: "POST",
      token,
      body: input,
    });
  },
  chat(matchId: string, token: string, text: string): Promise<{ message: ChatMessage }> {
    return apiFetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
      method: "POST",
      token,
      body: { text },
    });
  },
  ask(matchId: string, question: string): Promise<AskResponse> {
    return apiFetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: "POST",
      body: { question },
    });
  },
  pushKey(): Promise<{ publicKey: string }> {
    return apiFetch("/api/push/key");
  },
  pushSubscribe(matchId: string, subscription: PushSubscriptionJSON): Promise<unknown> {
    return apiFetch(`/api/matches/${encodeURIComponent(matchId)}/push/subscribe`, {
      method: "POST",
      body: { endpoint: subscription.endpoint, keys: subscription.keys },
    });
  },
  pushUnsubscribe(endpoint: string): Promise<unknown> {
    return apiFetch("/api/push/unsubscribe", { method: "POST", body: { endpoint } });
  },
  simulate(matchId: string, token: string, count: number): Promise<{ generated: number; balls: Ball[] }> {
    return apiFetch(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
      method: "POST",
      token,
      body: { count },
    });
  },
};

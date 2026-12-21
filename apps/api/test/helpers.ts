import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { buildApp, type BuildAppOptions, type BuiltApp } from "../src/app.js";
import type { LlmClient } from "../src/ai/llm.js";

/** Tests must never make live provider calls just because a local .env has keys. */
const disabledTestLlm: LlmClient = {
  enabled: false,
  provider: "template",
  model: "test-template",
  async complete() {
    return null;
  },
};

export const TEST_ADMIN = {
  email: "admin@test.local",
  password: "admin-password-123",
  name: "Test Admin",
};

export async function makeApp(overrides: Partial<BuildAppOptions> = {}): Promise<BuiltApp> {
  return buildApp({
    databaseUrl: "",
    dbPath: ":memory:",
    simulator: false,
    webDist: false,
    redisUrl: "",
    admin: TEST_ADMIN,
    jwtSecret: "test-secret",
    llm: disabledTestLlm,
    ...overrides,
  });
}

export function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

export function post(
  app: FastifyInstance,
  url: string,
  payload: unknown,
  token?: string,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "POST",
    url,
    payload: payload as object,
    headers: token ? bearer(token) : {},
  });
}

export function get(
  app: FastifyInstance,
  url: string,
  token?: string,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "GET",
    url,
    headers: token ? bearer(token) : {},
  });
}

export async function signup(
  app: FastifyInstance,
  name = "Test Fan",
  email = `fan-${Math.random().toString(36).slice(2, 10)}@test.local`,
  password = "password123",
): Promise<{ token: string; user: { id: string; email: string; name: string; role: string } }> {
  const response = await post(app, "/api/auth/signup", { email, password, name });
  if (response.statusCode !== 201) {
    throw new Error(`signup failed: ${response.statusCode} ${response.body}`);
  }
  return response.json();
}

export async function login(
  app: FastifyInstance,
  email: string,
  password: string,
): Promise<string> {
  const response = await post(app, "/api/auth/login", { email, password });
  if (response.statusCode !== 200) {
    throw new Error(`login failed: ${response.statusCode} ${response.body}`);
  }
  return response.json().token;
}

export function loginAdmin(app: FastifyInstance): Promise<string> {
  return login(app, TEST_ADMIN.email, TEST_ADMIN.password);
}

export async function waitFor<T>(
  fn: () => T | Promise<T | undefined | null | false> | undefined | null | false,
  timeoutMs = 3000,
  label = "condition",
): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

/** Advance controlled deliveries for one full over. */
export function overDeliveries(
  runs: number[],
  extra?: { batter?: string; bowler?: string },
): Array<{
  batter: string;
  bowler: string;
  runsOffBat: number;
  extraType: null;
  wicket: boolean;
}> {
  return runs.map((runsOffBat) => ({
    batter: extra?.batter ?? "Test Batter",
    bowler: extra?.bowler ?? "Test Bowler",
    runsOffBat,
    extraType: null,
    wicket: false,
  }));
}

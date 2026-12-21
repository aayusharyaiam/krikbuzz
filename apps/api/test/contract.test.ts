import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BuiltApp } from "../src/app.js";
import { get, loginAdmin, makeApp, post, signup } from "./helpers.js";

describe("HTTP contract", () => {
  let built: BuiltApp;
  let adminToken: string;

  beforeAll(async () => {
    built = await makeApp();
    adminToken = await loginAdmin(built.app);
  });

  afterAll(async () => {
    await built.close();
  });

  it("GET /api/health returns exactly { status: 'ok' }", async () => {
    const response = await get(built.app, "/api/health");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });

  it("signup returns a bearer token and public user, never the password hash", async () => {
    const response = await post(built.app, "/api/auth/signup", {
      email: "Priya@Example.com",
      password: "password123",
      name: "Priya",
    });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(typeof body.token).toBe("string");
    expect(body.token.split(".")).toHaveLength(3);
    expect(body.user).toMatchObject({ email: "priya@example.com", name: "Priya", role: "fan" });
    expect(body.user.id).toBeTruthy();
    expect(body.user.password_hash).toBeUndefined();
    expect(body.user.passwordHash).toBeUndefined();
  });

  it("ignores a role sent in the signup body (server assigns fan)", async () => {
    const response = await post(built.app, "/api/auth/signup", {
      email: "wannabe-admin@test.local",
      password: "password123",
      name: "Wannabe",
      role: "admin",
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().user.role).toBe("fan");
  });

  it("rejects duplicate email, bad credentials, and short passwords", async () => {
    const first = await post(built.app, "/api/auth/signup", {
      email: "dup@test.local",
      password: "password123",
      name: "Dup",
    });
    expect(first.statusCode).toBe(201);

    const duplicate = await post(built.app, "/api/auth/signup", {
      email: "DUP@test.local",
      password: "password123",
      name: "Dup Again",
    });
    expect(duplicate.statusCode).toBe(409);

    const wrong = await post(built.app, "/api/auth/login", {
      email: "dup@test.local",
      password: "wrong-password",
    });
    expect(wrong.statusCode).toBe(401);

    const missing = await post(built.app, "/api/auth/login", {
      email: "nobody@test.local",
      password: "password123",
    });
    expect(missing.statusCode).toBe(401);

    const short = await post(built.app, "/api/auth/signup", {
      email: "short@test.local",
      password: "short",
      name: "Short",
    });
    expect(short.statusCode).toBe(400);
  });

  it("login returns { token, user } and the token authenticates /api/auth/me", async () => {
    const created = await signup(built.app, "Login Fan", "login-fan@test.local");
    const login = await post(built.app, "/api/auth/login", {
      email: "login-fan@test.local",
      password: "password123",
    });
    expect(login.statusCode).toBe(200);
    const body = login.json();
    expect(body.token).toBeTruthy();
    expect(body.user).toEqual(created.user);

    const me = await get(built.app, "/api/auth/me", body.token);
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe("login-fan@test.local");
  });

  it("protected routes reject missing and invalid bearer tokens", async () => {
    const noToken = await post(built.app, "/api/matches/demo/simulate", { count: 1 });
    expect(noToken.statusCode).toBe(401);

    const badToken = await post(built.app, "/api/matches/demo/simulate", { count: 1 }, "not-a-jwt");
    expect(badToken.statusCode).toBe(401);

    const meNoToken = await get(built.app, "/api/auth/me");
    expect(meNoToken.statusCode).toBe(401);
  });

  it("GET /api/matches lists the always-live demo match", async () => {
    const response = await get(built.app, "/api/matches");
    expect(response.statusCode).toBe(200);
    const { matches } = response.json();
    expect(Array.isArray(matches)).toBe(true);
    const demo = matches.find((match: { id: string }) => match.id === "demo");
    expect(demo).toBeTruthy();
    expect(demo.status).toBe("live");
    expect(demo.score).toMatchObject({ runs: 0, wickets: 0, overs: "0.0", legalBalls: 0, runRate: 0 });
  });

  it("POST /simulate is admin only; a fan gets 403", async () => {
    const fan = await signup(built.app);
    const forbidden = await post(built.app, "/api/matches/demo/simulate", { count: 1 }, fan.token);
    expect(forbidden.statusCode).toBe(403);

    const admin = await post(built.app, "/api/matches/demo/simulate", { count: 1 }, adminToken);
    expect(admin.statusCode).toBe(200);
    expect(admin.json().generated).toBe(1);
    expect(admin.json().balls).toHaveLength(1);
  });

  it("simulate returns increasing integer sequence numbers", async () => {
    const response = await post(built.app, "/api/matches/demo/simulate", { count: 5 }, adminToken);
    expect(response.statusCode).toBe(200);
    const seqs = response.json().balls.map((ball: { seq: number }) => ball.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
    for (let i = 1; i < seqs.length; i += 1) {
      expect(seqs[i]).toBeGreaterThan(seqs[i - 1]);
    }
    expect(Number.isInteger(seqs[0])).toBe(true);
  });

  it("GET /api/matches/:id/balls?since=N returns every ball after N, in order", async () => {
    const all = await get(built.app, "/api/matches/demo/balls?since=0");
    expect(all.statusCode).toBe(200);
    const balls = all.json().balls;
    expect(balls.length).toBeGreaterThanOrEqual(6);
    const seqs = balls.map((ball: { seq: number }) => ball.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));

    const pivot = seqs[2];
    const after = await get(built.app, `/api/matches/demo/balls?since=${pivot}`);
    expect(after.statusCode).toBe(200);
    const afterSeqs = after.json().balls.map((ball: { seq: number }) => ball.seq);
    expect(afterSeqs).toEqual(seqs.slice(3));
    expect(afterSeqs.every((seq: number) => seq > pivot)).toBe(true);

    const latest = await get(built.app, `/api/matches/demo/balls?since=${seqs.at(-1)}`);
    expect(latest.json().balls).toEqual([]);
  });

  it("balls expose the stored fields and score snapshot", async () => {
    const response = await get(built.app, "/api/matches/demo/balls?since=0");
    const ball = response.json().balls[0];
    expect(ball).toMatchObject({
      matchId: "demo",
      seq: 1,
      innings: 1,
      legal: expect.any(Boolean),
      batter: expect.any(String),
      bowler: expect.any(String),
      totalRuns: expect.any(Number),
      wicket: expect.any(Boolean),
    });
    expect(ball.score).toMatchObject({
      runs: expect.any(Number),
      wickets: expect.any(Number),
      overs: expect.any(String),
      legalBalls: expect.any(Number),
      runRate: expect.any(Number),
    });
  });

  it("returns 404 for an unknown match across match endpoints", async () => {
    expect((await get(built.app, "/api/matches/nope/balls?since=0")).statusCode).toBe(404);
    expect((await get(built.app, "/api/matches/nope")).statusCode).toBe(404);
    expect((await get(built.app, "/api/matches/nope/leaderboard")).statusCode).toBe(404);
    expect((await post(built.app, "/api/matches/nope/ask", { question: "score?" })).statusCode).toBe(404);
  });

  it("validate body schemas with 400 errors", async () => {
    const missing = await post(built.app, "/api/auth/signup", { email: "x@y.z" });
    expect(missing.statusCode).toBe(400);
    const badAsk = await post(built.app, "/api/matches/demo/ask", {});
    expect(badAsk.statusCode).toBe(400);
  });
});

#!/usr/bin/env node
/**
 * End-to-end smoke test for a running Krikbuzz server.
 *
 *   BASE_URL=http://localhost:4000 node scripts/smoke.mjs
 *
 * Exercises the public HTTP contract, auth, predictions, chat moderation,
 * grounded Q&A, admin simulate, live WebSocket fan-out and reconnect replay.
 */

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:4000").replace(/\/$/, "");
const WS_URL = (process.env.WS_URL ?? BASE_URL.replace(/^http/, "ws")).replace(/\/$/, "");
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "admin@krikbuzz.dev";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "admin12345";

let failures = 0;
const results = [];

function check(name, condition, detail = "") {
  if (condition) {
    results.push(`  ✓ ${name}`);
  } else {
    failures += 1;
    results.push(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function request(method, path, { body, token } = {}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON response
  }
  return { status: response.status, headers: response.headers, json, text };
}

function openSocket(matchId, since) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_URL}/ws?matchId=${matchId}&since=${since}`);
    const messages = [];
    const receivedAt = [];
    ws.addEventListener("message", (event) => {
      try {
        const parsed = JSON.parse(event.data);
        messages.push(parsed);
        if (parsed.type === "ball") receivedAt.push(Date.now());
      } catch {
        // ignore non-JSON frames
      }
    });
    ws.addEventListener("open", () => resolve({ ws, messages, receivedAt }));
    ws.addEventListener("error", (event) => reject(new Error(`websocket error: ${event.message ?? "unknown"}`)));
  });
}

async function waitFor(fn, timeoutMs, label) {
  const started = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const suffix = Math.random().toString(36).slice(2, 8);
const fanEmail = `smoke-${suffix}@krikbuzz.test`;
const password = "smoke-password-123";

async function main() {
  console.log(`Krikbuzz smoke test against ${BASE_URL}\n`);

  // ── health / matches ──
  const health = await request("GET", "/api/health");
  check("GET /api/health → { status: 'ok' }", health.status === 200 && health.json?.status === "ok");

  const matches = await request("GET", "/api/matches");
  const demo = matches.json?.matches?.find((match) => match.id === "demo");
  check("GET /api/matches lists the demo match", matches.status === 200 && Boolean(demo));
  check("demo match has a scoreboard snapshot", Boolean(demo?.score && typeof demo.score.overs === "string"));

  // ── auth ──
  const signup = await request("POST", "/api/auth/signup", {
    body: { email: fanEmail, password, name: "Smoke Fan" },
  });
  check("POST /api/auth/signup returns 201 + token + user", signup.status === 201 && Boolean(signup.json?.token) && signup.json?.user?.email === fanEmail);
  check("signup never returns a password hash", signup.json?.user?.password_hash === undefined);
  const fanToken = signup.json?.token;

  const login = await request("POST", "/api/auth/login", { body: { email: fanEmail, password } });
  check("POST /api/auth/login returns 200 + token", login.status === 200 && Boolean(login.json?.token));

  const me = await request("GET", "/api/auth/me", { token: fanToken });
  check("GET /api/auth/me authenticates the bearer token", me.status === 200 && me.json?.user?.role === "fan");

  // ── admin ──
  const adminLogin = await request("POST", "/api/auth/login", {
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  check("seeded admin can log in", adminLogin.status === 200 && adminLogin.json?.user?.role === "admin");
  const adminToken = adminLogin.json?.token;

  const fanSimulate = await request("POST", "/api/matches/demo/simulate", { body: { count: 1 }, token: fanToken });
  check("fan is forbidden from /simulate (403)", fanSimulate.status === 403);

  // ── WebSocket: replay + live ball ──
  const beforeBalls = await request("GET", "/api/matches/demo/balls?since=0");
  const allBefore = beforeBalls.json?.balls ?? [];
  const latestSeq = allBefore.at(-1)?.seq ?? 0;

  const replaySince = Math.max(0, latestSeq - 2);
  const expectedReplay = allBefore.filter((ball) => ball.seq > replaySince).map((ball) => ball.seq);
  const client = await openSocket("demo", replaySince);
  await waitFor(() => client.messages.some((message) => message.type === "hello"), 5000, "hello");
  if (expectedReplay.length > 0) {
    await waitFor(
      () => client.messages.filter((message) => message.type === "ball").length >= expectedReplay.length,
      5000,
      "replay backlog",
    );
  }
  const replayed = client.messages.filter((message) => message.type === "ball").map((message) => message.seq);
  check(
    `reconnect replays missed balls after since=${replaySince} in order`,
    JSON.stringify(replayed.slice(0, expectedReplay.length)) === JSON.stringify(expectedReplay),
  );

  const simulated = await request("POST", "/api/matches/demo/simulate", { body: { count: 1 }, token: adminToken });
  const responseAt = Date.now();
  check("admin /simulate generates one ball", simulated.status === 200 && simulated.json?.generated === 1);
  const liveBall = simulated.json?.balls?.[0];
  check(
    "ball seq is an increasing integer",
    Boolean(liveBall) && Number.isInteger(liveBall.seq) && liveBall.seq > latestSeq,
  );
  if (liveBall) {
    const live = await waitFor(
      () => client.messages.find((message) => message.type === "ball" && message.seq === liveBall.seq),
      3000,
      "live ball over WebSocket",
    );
    check("live ball arrives over WebSocket", Boolean(live));
    // Fan-out latency: time from the ball being committed/returned by the API
    // to this subscriber receiving it (independent of database round trips).
    const ballMessages = client.messages.filter((message) => message.type === "ball");
    const arrivedAt = client.receivedAt[ballMessages.findIndex((message) => message.seq === liveBall.seq)];
    const fanoutMs = arrivedAt === undefined ? Infinity : Math.max(0, arrivedAt - responseAt);
    check("live ball is fanned out in under 1 second", fanoutMs < 1000, `${fanoutMs}ms after commit`);
    check("live ball message is { type: 'ball', seq }", live?.type === "ball" && Number.isInteger(live?.seq));
  }
  client.ws.close();

  // ── balls endpoint ──
  const afterBalls = await request("GET", `/api/matches/demo/balls?since=${latestSeq}`);
  const newSeqs = (afterBalls.json?.balls ?? []).map((ball) => ball.seq);
  check("GET /balls?since=N returns every ball after N", afterBalls.status === 200 && newSeqs.length >= 1 && newSeqs.every((seq) => seq > latestSeq));

  // ── state snapshot ──
  const stateResponse = await request("GET", "/api/matches/demo/state", { token: fanToken });
  check(
    "GET /state returns scorecard, leaderboard, chat and serverTime",
    stateResponse.status === 200 &&
      Boolean(stateResponse.json?.state) &&
      Array.isArray(stateResponse.json?.leaderboard) &&
      Array.isArray(stateResponse.json?.chat) &&
      Boolean(stateResponse.json?.serverTime),
  );

  // ── predictions ──
  // The live simulator keeps moving, so re-read the snapshot and retry if the
  // over we tried to predict started between the read and the write.
  const sameFanToken = fanToken;
  let accepted = null;
  let snapshot = null;
  let lastPredictionError = "";
  // A cycle ends with an 8 s reset pause, during which predictions are
  // locked. Wait briefly between attempts so a run that lands on the pause
  // resumes once the next cycle starts.
  for (let attempt = 0; attempt < 20 && !accepted; attempt += 1) {
    const snapResponse = await request("GET", "/api/matches/demo/state", { token: sameFanToken });
    const snap = snapResponse.json?.state;
    if (!snap) continue;
    const ballsThisOver = (snap.score?.legalBalls ?? 0) % 6;
    const openOver = ballsThisOver === 0 ? snap.currentOver : Math.min(snap.currentOver + 1, snap.formatOvers);
    const prediction = await request("POST", "/api/matches/demo/predictions", {
      body: { innings: snap.currentInnings, over: openOver, bucket: "6-10" },
      token: sameFanToken,
    });
    if (prediction.status === 201) {
      accepted = prediction.json.prediction;
      snapshot = snap;
      break;
    }
    lastPredictionError = prediction.text;
    if (!(prediction.status === 409 && prediction.json?.code === "prediction_locked")) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
  check(
    "POST /predictions accepts the open over",
    Boolean(accepted) && accepted.bucket === "6-10",
    accepted ? "" : lastPredictionError,
  );

  if (accepted) {
    const duplicate = await request("POST", "/api/matches/demo/predictions", {
      body: { innings: accepted.innings, over: accepted.over, bucket: "0-5" },
      token: sameFanToken,
    });
    check(
      "second prediction for the same over is rejected (409)",
      duplicate.status === 409 && duplicate.json?.code === "prediction_exists",
      duplicate.text,
    );
  }

  let locked = null;
  for (let attempt = 0; attempt < 4 && !locked; attempt += 1) {
    const snapResponse = await request("GET", "/api/matches/demo/state");
    const snap = snapResponse.json?.state;
    if (!snap) continue;
    const formatOvers = snap.formatOvers ?? 20;
    const candidate = snap.currentOver + 4 <= formatOvers ? snap.currentOver + 4 : 1;
    const response = await request("POST", "/api/matches/demo/predictions", {
      body: { innings: snap.currentInnings, over: candidate, bucket: "0-5" },
      token: sameFanToken,
    });
    if (response.status === 409 && response.json?.code === "prediction_locked") {
      locked = response;
    }
  }
  check("prediction for a non-open over is locked (409)", Boolean(locked) && locked.json?.code === "prediction_locked");

  const leaderboard = await request("GET", "/api/matches/demo/leaderboard");
  check(
    "GET /leaderboard returns an array",
    leaderboard.status === 200 && Array.isArray(leaderboard.json?.leaderboard) && Array.isArray(leaderboard.json?.entries),
  );

  // ── chat ──
  const chat = await request("POST", "/api/matches/demo/chat", {
    body: { text: `Great shot! (${suffix})` },
    token: fanToken,
  });
  check("POST /chat stores a clean message (201)", chat.status === 201 && chat.json?.message?.name === "Smoke Fan", chat.text);

  const history = await request("GET", "/api/matches/demo/chat?limit=50");
  check(
    "GET /chat history includes the message",
    history.status === 200 && history.json?.messages?.some((message) => message.text === `Great shot! (${suffix})`),
  );

  const blocked = await request("POST", "/api/matches/demo/chat", {
    body: { text: "You are an idiot" },
    token: fanToken,
  });
  check("AI moderation blocks abuse with HTTP 422", blocked.status === 422 && blocked.json?.code === "moderation_blocked", blocked.text);

  // ── Ask the match (grounded Q&A) ──
  const ask = await request("POST", "/api/matches/demo/ask", { body: { question: "What is the score?" } });
  check("POST /ask returns a score answer with a string answer", ask.status === 200 && typeof ask.json?.answer === "string" && ask.json.answer.length > 0);
  check("ask answer is grounded in the stored score", ask.json?.grounded === true && ask.json?.intent === "score");

  const refusal = await request("POST", "/api/matches/demo/ask", { body: { question: "What is the weather on Mars?" } });
  check(
    "ask refuses unanswerable questions without inventing numbers",
    refusal.status === 200 && refusal.json?.intent === "unknown" && /cannot answer|stored data/i.test(refusal.json?.answer ?? "") && !/\d/.test(refusal.json?.answer ?? ""),
  );

  // ── commentary (off the live path) ──
  if (liveBall) {
    const commented = await waitFor(async () => {
      const response = await request("GET", `/api/matches/demo/balls?since=${liveBall.seq - 1}&limit=1`);
      return response.json?.balls?.[0]?.commentary ? response.json.balls[0] : null;
    }, 8000, "commentary line").catch(() => null);
    check("every new ball gets a one-line commentary", Boolean(commented?.commentary) && !String(commented.commentary).includes("\n"));
  }

  console.log(results.join("\n"));
  console.log(`\n${failures === 0 ? "PASS" : "FAIL"} — ${results.length - failures}/${results.length} checks passed`);
  if (failures > 0) process.exit(1);
}

main().catch((error) => {
  console.error("Smoke test crashed:", error);
  process.exit(1);
});

#!/usr/bin/env node
/**
 * Fan-out benchmark: 50 concurrent WebSocket fans must all receive the same
 * live ball in under one second.
 *
 *   BASE_URL=http://localhost:4000 node scripts/fanout-50.mjs
 */

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:4000").replace(/\/$/, "");
const WS_URL = (process.env.WS_URL ?? BASE_URL.replace(/^http/, "ws")).replace(/\/$/, "");
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "admin@krikbuzz.dev";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "admin12345";
const CLIENTS = Number(process.env.CLIENTS ?? 50);
const LIMIT_MS = Number(process.env.LIMIT_MS ?? 1000);

async function post(path, body, token) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  return { status: response.status, json };
}

async function get(path) {
  const response = await fetch(`${BASE_URL}${path}`);
  return { status: response.status, json: await response.json() };
}

function connect(since) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_URL}/ws?matchId=demo&since=${since}`);
    const client = { ws, hello: false, balls: new Map() };
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "hello") client.hello = true;
      if (message.type === "ball") client.balls.set(message.seq, Date.now());
      if (message.type === "hello" || message.type === "ball") {
        if (client.onMessage) client.onMessage(message);
      }
    });
    ws.addEventListener("open", () => resolve(client));
    ws.addEventListener("error", () => reject(new Error("websocket connection failed")));
  });
}

async function waitFor(fn, timeoutMs, label) {
  const started = Date.now();
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function main() {
  const admin = await post("/api/auth/login", { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  if (admin.status !== 200 || !admin.json?.token) {
    throw new Error(`admin login failed (${admin.status}); set ADMIN_EMAIL / ADMIN_PASSWORD`);
  }
  const token = admin.json.token;

  const balls = await get("/api/matches/demo/balls?since=0");
  const all = balls.json?.balls ?? [];
  const startSeq = all.at(-1)?.seq ?? 0;

  console.log(`Connecting ${CLIENTS} WebSocket fans to ${WS_URL} (since=${startSeq})…`);
  const connectStart = Date.now();
  const clients = [];
  for (let index = 0; index < CLIENTS; index += 8) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(8, CLIENTS - index) }, () => connect(startSeq)),
    );
    clients.push(...batch);
  }
  await waitFor(() => clients.every((client) => client.hello), 15000, "hello for every client");
  console.log(`Connected in ${Date.now() - connectStart}ms. Simulating one ball…`);

  const sentAt = Date.now();
  const simulated = await post("/api/matches/demo/simulate", { count: 1 }, token);
  if (simulated.status !== 200 || !simulated.json?.balls?.[0]) {
    throw new Error(`simulate failed (${simulated.status}): ${JSON.stringify(simulated.json)}`);
  }
  const target = simulated.json.balls[0].seq;

  await waitFor(
    () => clients.every((client) => client.balls.has(target)),
    10000,
    `ball seq ${target} on every client`,
  );

  const arrivals = clients.map((client) => client.balls.get(target));
  const maxLatency = Math.max(...arrivals) - sentAt;
  const minLatency = Math.min(...arrivals) - sentAt;
  const avgLatency = Math.round(arrivals.reduce((sum, at) => sum + at - sentAt, 0) / arrivals.length);
  const spread = Math.max(...arrivals) - Math.min(...arrivals);

  for (const client of clients) client.ws.close();

  console.log(
    `seq ${target}: min ${minLatency}ms · avg ${avgLatency}ms · max ${maxLatency}ms · spread ${spread}ms`,
  );
  const ok = maxLatency < LIMIT_MS;
  console.log(
    `${ok ? "PASS" : "FAIL"} — ${clients.length}/${CLIENTS} fans received the ball ${ok ? "within" : "after"} ${LIMIT_MS}ms`,
  );
  if (!ok) process.exit(1);
}

main().catch((error) => {
  console.error("Fan-out test failed:", error);
  process.exit(1);
});

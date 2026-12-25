#!/usr/bin/env node
/**
 * Watch a running server the way the evaluation does. Needs no admin login.
 *
 *   BASE_URL=https://your-app.example SECONDS=30 node scripts/live-check.mjs
 *
 * 50 fans watch the simulator. Every ball must reach every fan within 1s, in
 * order and exactly once, with no more than 3s between balls. Ten of the fans
 * drop off halfway and reconnect with their last seq; they must miss nothing.
 */
const BASE = (process.env.BASE_URL ?? "http://localhost:4000").replace(/\/$/, "");
const FANS = Number(process.env.CLIENTS ?? 50);
const SECONDS = Number(process.env.SECONDS ?? 30);
const DROPPED = Math.min(10, FANS);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const { matches } = await (await fetch(`${BASE}/api/matches`)).json();
const since = matches.find((match) => match.id === "demo").lastSeq;

/** seq -> { createdAt, arrivals of live (not replayed) deliveries } */
const balls = new Map();

function connect(fan) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/ws?matchId=demo&since=${fan.seqs.at(-1) ?? since}`);
    fan.ws = ws;
    let replayUpTo = Infinity;
    ws.onmessage = ({ data }) => {
      const now = Date.now();
      const message = JSON.parse(data);
      if (message.type === "hello") {
        replayUpTo = message.seq;
        resolve();
      }
      if (message.type !== "ball") return;
      fan.seqs.push(message.seq);
      if (message.seq <= replayUpTo) return;
      const ball = balls.get(message.seq) ?? { createdAt: Date.parse(message.createdAt), arrivals: [] };
      ball.arrivals.push(now);
      balls.set(message.seq, ball);
    };
    ws.onerror = () => reject(new Error("WebSocket failed"));
  });
}

const fans = Array.from({ length: FANS }, () => ({ seqs: [], ws: null }));
await Promise.all(fans.map(connect));
console.log(`${FANS} fans connected to ${BASE}; watching for ${SECONDS}s…`);

await wait((SECONDS * 1000) / 3);
for (const fan of fans.slice(0, DROPPED)) fan.ws.close();
await wait((SECONDS * 1000) / 3);
await Promise.all(fans.slice(0, DROPPED).map(connect));
await wait((SECONDS * 1000) / 3);
for (const fan of fans) fan.ws.close();

const seen = [...balls.entries()].sort(([a], [b]) => a - b);
// The last ball may still have been in flight when we hung up.
const settled = seen.slice(0, -1);
const last = settled.at(-1)?.[0] ?? since;
const latency = settled.map(([, ball]) => Math.max(...ball.arrivals) - ball.createdAt);
const spread = settled.map(([, ball]) => Math.max(...ball.arrivals) - Math.min(...ball.arrivals));
const gaps = seen.slice(1).map(([, ball], index) => ball.createdAt - seen[index][1].createdAt);
const complete = fans.filter((fan) => {
  const got = fan.seqs.filter((seq) => seq <= last);
  return got.length === last - since && got.every((seq, index) => seq === since + index + 1);
});

const checks = [
  [`balls bowled (${settled.length})`, settled.length > 0],
  [`every ball, in order, once: ${complete.length}/${FANS} fans`, complete.length === FANS],
  [`slowest fan ${Math.max(...latency)}ms after the ball was created (limit 1000)`, Math.max(...latency) < 1000],
  [`first to last fan ${Math.max(...spread)}ms`, Math.max(...spread) < 1000],
  [`longest gap between balls ${Math.max(...gaps)}ms (limit 3000)`, Math.max(...gaps) <= 3000],
];
for (const [label, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);

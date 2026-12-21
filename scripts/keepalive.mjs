#!/usr/bin/env node
/**
 * Keepalive ping for a hosted Krikbuzz instance.
 *
 *   APP_URL=https://krikbuzz.onrender.com node scripts/keepalive.mjs
 *   node scripts/keepalive.mjs https://krikbuzz.onrender.com
 *
 * Render's free web service sleeps after 15 minutes without inbound traffic.
 * GitHub Actions runs this every 10 minutes (see .github/workflows/keepalive.yml)
 * so the service and its in-process match simulator stay awake.
 *
 * Exits 0 when GET /api/health returns HTTP 200 with {"status":"ok"} within the
 * timeout; exits 1 otherwise (after a couple of retries for transient wake-up
 * failures) so the workflow run is visibly marked failed.
 */

const KEEPALIVE_TIMEOUT_MS = Number(process.env.KEEPALIVE_TIMEOUT_MS ?? 25_000);
const KEEPALIVE_ATTEMPTS = Math.max(1, Number(process.env.KEEPALIVE_ATTEMPTS ?? 2));
const KEEPALIVE_RETRY_DELAY_MS = Math.max(0, Number(process.env.KEEPALIVE_RETRY_DELAY_MS ?? 5_000));

const rawUrl = (process.argv[2] ?? process.env.APP_URL ?? "").trim();

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log("Usage: APP_URL=https://your-service.onrender.com node scripts/keepalive.mjs");
  console.log("       node scripts/keepalive.mjs https://your-service.onrender.com");
  process.exit(0);
}

if (!rawUrl) {
  console.error(
    "APP_URL is not set. Add it as a repository variable (Settings → Secrets and variables → Actions → Variables) " +
      "or pass it as the first argument. Example: APP_URL=https://krikbuzz.onrender.com",
  );
  process.exit(1);
}

function normaliseBase(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("unsupported protocol");
    url.pathname = url.pathname.replace(/\/+$/, "");
    url.search = "";
    url.hash = "";
    return url;
  } catch {
    console.error(`APP_URL is not a valid http(s) URL: ${value}`);
    process.exit(1);
  }
}

const baseUrl = normaliseBase(rawUrl);
// Strip a trailing slash so "//api/health" is not mistaken for a host name.
const basePath = baseUrl.pathname.replace(/\/+$/, "");
const healthUrl = new URL(`${baseUrl.origin}${basePath}/api/health`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function ping() {
  const startedAt = Date.now();
  const response = await fetch(healthUrl, {
    method: "GET",
    headers: {
      accept: "application/json",
      "cache-control": "no-store",
      "user-agent": "krikbuzz-keepalive/1.0 (+https://github.com/aayusharyaiam/krikbuzz)",
    },
    signal: AbortSignal.timeout(KEEPALIVE_TIMEOUT_MS),
  });
  const elapsedMs = Date.now() - startedAt;
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // Non-JSON responses (for example a Render wake-up page) are failures below.
  }
  const ok = response.status === 200 && body?.status === "ok";
  return { ok, status: response.status, elapsedMs, body, text: text.slice(0, 200) };
}

let lastError = "";
for (let attempt = 1; attempt <= KEEPALIVE_ATTEMPTS; attempt += 1) {
  try {
    const result = await ping();
    if (result.ok) {
      console.log(
        `[keepalive] ${new Date().toISOString()} ${healthUrl.href} -> ${result.status} ${result.elapsedMs}ms (attempt ${attempt}/${KEEPALIVE_ATTEMPTS})`,
      );
      process.exit(0);
    }
    lastError = `HTTP ${result.status} in ${result.elapsedMs}ms: ${result.text || "(empty body)"}`;
  } catch (error) {
    lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
  if (attempt < KEEPALIVE_ATTEMPTS) {
    console.warn(`[keepalive] attempt ${attempt} failed (${lastError}); retrying in ${KEEPALIVE_RETRY_DELAY_MS}ms`);
    await sleep(KEEPALIVE_RETRY_DELAY_MS);
  }
}

console.error(`[keepalive] ${new Date().toISOString()} ${healthUrl.href} FAILED: ${lastError}`);
process.exit(1);

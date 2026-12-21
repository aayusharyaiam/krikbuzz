# Hosting Krikbuzz Live for free (Render + free Postgres + 10-minute keep-alive)

This guide deploys the whole app — REST API, WebSocket feed, always-live `demo`
simulator and the built React PWA — to a **Render Free Web Service** with **no
credit card**, backed by a **free Postgres database**, and kept awake by a
**10-minute health-check workflow**. It also explains the free-tier limits that
can bite a 24/7 deployment and how to stay inside them.

Files added for this setup:

| File | Purpose |
| --- | --- |
| `render.yaml` | Render Blueprint: one free Node web service with build/start commands, health check and environment variables. |
| `scripts/keepalive.mjs` | Zero-dependency keep-alive ping for `GET /api/health` (retries, timeout, clear exit codes). |
| `.github/workflows/keepalive.yml` | GitHub Actions schedule (`*/10 * * * *`) plus manual trigger that runs the keep-alive script against your `APP_URL` repository variable (succeeds with a notice when no URL is configured). |
| `.github/workflows/ci.yml` | CI/CD verification on pushes and pull requests: typecheck, tests, build, production-server contract smoke and 50-fan WebSocket fan-out. Render deploys `master` only after these checks pass. |

> Free-tier figures below were checked in December 2026. Providers change
> limits; verify on Render, Neon and Supabase pricing pages before relying on
> them for anything important.

---

## 1. Topology at a glance

| Piece | Service | Cost | Notes |
| --- | --- | --- | --- |
| API + WebSocket + simulator + built web client | Render Free Web Service | $0, no card | Single Node process serves everything from one origin; TLS (`https://` / `wss://`) on `*.onrender.com`. |
| Database | **Supabase Free** (recommended for round-the-clock uptime) **or Neon Free** (already provisioned for this repo) | $0, no card | Any PostgreSQL connection string works via `DATABASE_URL`. The schema is created automatically at boot. |
| CI/CD | GitHub Actions CI + Render auto-deploy on passing checks | $0 | Pushes and PRs run typecheck, tests, build and production smoke; Render deploys `master` only when CI is green. |
| Keep-alive | GitHub Actions every 10 minutes + optional external 5-minute monitor | $0 | Render free sleeps a web service after 15 minutes without inbound traffic. |
| AI | Groq + Gemini free tiers with ordered failover, plus grounded templates | $0 | Routine background calls are rationed; interactive Ask and chat moderation are never rationed. |

Why not Vercel: the API is a long-lived Fastify server with a persistent
WebSocket hub and an in-process simulator, which does not fit serverless
functions. Render runs it as one normal Node process, and `render.yaml` also
gives the simulator a single leader.

Why not Render's free Postgres: it **expires 30 days after creation**, which
fails the "at least one month" requirement. A free Render web service's disk is
also ephemeral, so the database must live outside Render.

---

## 2. Free-tier limits that matter (December 2026)

### Render Free Web Service

- **No credit card required**; sign in with GitHub.
- **0.1 CPU / 512 MB RAM**, single instance, no shell access, no persistent disk.
- **750 free instance hours per workspace per calendar month.** A 31-day month
  is 744 hours, so one service running 24/7 uses almost all of the allowance;
  redeploys and manual restarts while it is already running can push it over.
  If the allowance runs out, Render suspends all free web services in the
  workspace until the start of the next month.
- **Spins down after 15 minutes without inbound traffic** (HTTP requests or
  WebSocket messages). The next request wakes it in about a minute and shows a
  loading page to browsers.
- Render may restart a free service at any time. Files written to disk are lost
  on deploy, restart or spin-down.
- Free services count against the workspace's monthly outbound bandwidth and
  build pipeline minutes. Demo traffic is small, but check **Billing →
  Monthly Included Usage** if you share the workspace with other apps.
- `onrender.com` subdomains get managed TLS. Custom domains are supported on
  free web services too. WebSockets work on the standard `wss://` port.

### Render Free Postgres (not used here)

- 1 GB storage, single instance, **expires 30 days after creation** (14-day
  grace period to upgrade, then it is deleted). Not suitable for a permanent
  free demo.

### Neon Free (the project already provisioned for this repo)

- **1 GB Postgres storage per project** (up to 20 GB across projects).
- **100 CU-hours of compute per project per month**, and the smallest compute
  is **0.25 CU**, so that allowance is **about 400 active hours per month**.
  A compute that never sleeps (our simulator writes a ball every 2 seconds)
  runs ~730 hours and needs **~182.5 CU-hours/month**, which exceeds the free
  allowance about **16–17 days** into the billing cycle. The project's compute
  is then suspended until the next cycle.
- Scales to zero after 5 minutes of inactivity (cannot be disabled on Free),
  so an idle database is free but a continuously pinged one is not.
- 5 GB public network transfer per project per month; beyond that the compute
  is suspended until the next cycle (HTTP 402 on some endpoints).
- 6-hour instant-restore history, 1-day metrics.

### Supabase Free (recommended for true 24/7 on free tiers)

- **500 MB database size** per project, **5 GB egress per month**, unlimited
  API requests, 2 active free projects.
- **Pauses after 1 week of inactivity.** Keep-alive traffic and the simulator
  keep it active; there is no separate compute-hour cap on the Free plan.
- No credit card required. Connect with the project's PostgreSQL connection
  string (session pooler or direct connection; avoid the transaction pooler
  for this app's `SELECT … FOR UPDATE` transactions).

### Free LLM quotas

Groq and Gemini free tiers are time-limited demo allowances. The simulator
produces roughly 43,200 balls a day at the default 2-second interval; no free
LLM tier can narrate every ball around the clock. Krikbuzz is built for that:
see [AI behaviour and quotas](#7-ai-behaviour-and-quotas) below.

### The 24/7 math — read before choosing the database

- Keeping Render awake 24/7 uses almost all of the 750 monthly instance hours
  (~730). That is acceptable, but avoid unnecessary redeploys; a suspended free
  service comes back on the first of the next month.
- **Neon Free is fine for demos and intermittent use, but cannot stay active
  24/7 for a full month.** If you keep the service awake all month, point
  `DATABASE_URL` at a Supabase Free project instead (the app only needs a
  PostgreSQL URL).
- If you would rather stay on Neon, limit how long the service is kept awake
  (for example, disable the 10-minute schedule or ping only during part of
  the day). When Render spins down and Neon sleeps after 5 minutes idle, both
  quotas stop accruing; the next visitor waits about a minute for the cold
  start and everything resumes from the database.
- Ball-by-ball history is capped to the latest **5 cycles** (about an hour of
  play) at cycle rollover so the busiest table does not grow without bound.
  Users, predictions, chat messages and innings summaries are kept.

---

## 3. Prerequisites

1. The repository is pushed to GitHub (`master` branch is what `render.yaml`
   deploys). No secrets are committed: `.env` is gitignored.
2. A Render account (<https://dashboard.render.com>) signed in with GitHub —
   no card needed for the Free plan.
3. A Postgres database URL, one of:
   - **Supabase (recommended for 24/7):** create a free project, then copy the
     PostgreSQL connection string (see below).
   - **Neon (already provisioned here):** copy the connection string from the
     Neon console. Use the **pooled** connection string (hostname contains
     `-pooler`) and keep `sslmode=require`: the app uses a small `pg` pool and
     pooled endpoints survive Neon's scale-to-zero well.
4. Optional AI keys: `GROQ_API_KEY` and/or `GEMINI_API_KEY`. Both, or even
   just one, are enough; with none the app runs on grounded templates.

### Getting a Supabase connection string

1. Sign in at <https://supabase.com> with GitHub → **New project**.
2. Name it `krikbuzz`, choose a strong database password, pick the region
   closest to your Render region (Render `oregon` pairs well with a US West
   Supabase region), and create it. Wait for provisioning.
3. Open **Connect** (top bar) → **Connection string** → **URI** (or the
   "Session pooler" tab if your network is IPv6-only). Copy it, replace the
   `[YOUR-PASSWORD]` placeholder with the database password, and make sure it
   ends with `?sslmode=require` (add it if missing).
4. Keep the string private. It goes into Render's `DATABASE_URL` environment
   variable, never into git.

Nothing else is needed manually: on first boot the API creates its tables and
seeds the admin account (`CREATE TABLE IF NOT EXISTS` in
`apps/api/src/db/database.ts`).

---

## 4. Deploy on Render with the Blueprint

1. Open <https://dashboard.render.com> → **New** → **Blueprint**.
2. Pick the `krikbuzz` repository. Render reads `render.yaml` from the root and
   shows one service: `krikbuzz-live` (Free plan, Oregon, branch `master`,
   auto-deploy `checksPass`).
3. Fill in the environment variables Render prompts for (the ones marked
   `sync: false` in `render.yaml`):

   | Variable | Required | What to enter |
   | --- | --- | --- |
   | `DATABASE_URL` | Yes | Your Supabase or Neon PostgreSQL URL (with `sslmode=require`). |
   | `ADMIN_PASSWORD` | Yes | A strong password for the seeded admin account (`admin@krikbuzz.dev`). Do not leave the development default in a public deployment. |
   | `GROQ_API_KEY` | Optional | Groq API key (primary LLM). Leave blank to skip Groq. |
   | `GEMINI_API_KEY` | Optional | Google AI Studio key (fallback LLM). Leave blank to skip Gemini. |

   Render generates `JWT_SECRET` automatically and keeps it secret.
4. Click **Apply / Deploy**. The first build runs roughly:

   ```bash
   corepack enable
   pnpm install --frozen-lockfile --prod=false
   pnpm build          # tsup API bundle + Vite web bundle (with fonts)
   ```

   and then starts the service with:

   ```bash
   node apps/api/dist/index.js
   ```

   Render injects `PORT`; the app listens on `0.0.0.0`. The health check is
   `GET /api/health`, which returns `{"status":"ok"}` without touching the
   database.
5. When the deploy shows **Live**, open the service URL shown at the top of
   the page (for example `https://krikbuzz-live.onrender.com`, or a suffixed
   name if `krikbuzz-live` is taken). `/match/demo` is the live match and
   serves the built SPA from the same origin.

### Environment variables in `render.yaml`

| Variable | Value | Notes |
| --- | --- | --- |
| `NODE_VERSION` | `22.22.0` | Pinned for reproducible builds; Render's default is Node 24 and works too. |
| `NODE_ENV` | `production` | The build uses `--prod=false` so dev dependencies (TypeScript, Vite, tsup) are still installed. |
| `DATABASE_URL` | *secret* | PostgreSQL URL. Without it the app falls back to embedded PGlite on Render's ephemeral disk, so data disappears on every deploy, restart or spin-down. |
| `JWT_SECRET` | generated | Base64 secret generated by Render. Rotating it logs every fan out. |
| `ADMIN_EMAIL` | `admin@krikbuzz.dev` | Seeded admin for `POST /api/matches/:id/simulate`. |
| `ADMIN_PASSWORD` | *secret* | Choose your own; defaults are for local development only. |
| `SIMULATOR` | `on` | Keeps the `demo` match bowling every 2 seconds forever. |
| `BALL_INTERVAL_MS` | `2000` | Meets the "at least one ball every 3 seconds" rule. Do not raise above `3000` if you want to keep that guarantee. |
| `LLM_PROVIDERS` | `groq,gemini` | Ordered failover chain; providers without keys are skipped. |
| `GROQ_API_KEY`, `GEMINI_API_KEY` | *secret, optional* | Leave blank to use templates for AI features. |
| `LLM_BACKGROUND_INTERVAL_MS` | `120000` | At most one background LLM call (commentary or summary) every 2 minutes so free quotas last for interactive features. `0` disables rationing. |
| `CORS_ORIGIN` | `*` | The client is same-origin; tighten only if you add another origin. |

### Manual setup without the Blueprint

If you prefer to create the service by hand: **New → Web Service** →
connect the repo → **Runtime: Node**, **Region: Oregon**, **Branch: master**,
**Instance Type: Free**, then:

- **Build command:** `corepack enable && pnpm install --frozen-lockfile --prod=false && pnpm build`
- **Start command:** `node apps/api/dist/index.js`
- **Health check path:** `/api/health`
- Add the environment variables from the table above (let Render generate
  `JWT_SECRET`).

Do not set `PORT` or `HOST`; the defaults (`PORT` from Render, `HOST=0.0.0.0`)
are correct. `render.yaml` sets `autoDeployTrigger: checksPass`, so commits on
`master` are automatically deployed only after the GitHub Actions **CI**
workflow succeeds. In the Render dashboard, **Manual Deploy → Deploy latest
commit** remains available for rollbacks or re-deploys while CI is being set
up.

---

## 5. Verify the deployment

```bash
# 1. Health does not touch the database
curl -sS https://YOUR-SERVICE.onrender.com/api/health
# => {"status":"ok"}

# 2. Database-backed route and live match state
curl -sS https://YOUR-SERVICE.onrender.com/api/matches | head -c 400

# 3. Full contract smoke test (HTTP, auth, predictions, chat, Ask, WS, replay)
BASE_URL=https://YOUR-SERVICE.onrender.com \
ADMIN_EMAIL=admin@krikbuzz.dev \
ADMIN_PASSWORD='the password you set on Render' \
pnpm smoke

# 4. Optional 50-fan WebSocket fan-out check (be gentle on 0.1 CPU)
BASE_URL=https://YOUR-SERVICE.onrender.com pnpm smoke:50
```

In the browser:

- `https://YOUR-SERVICE.onrender.com` should show the signup/sign-in page on a
  phone-sized viewport without horizontal scrolling.
- Sign up as a fan, open `/match/demo`, confirm the score changes every
  couple of seconds, the live badge says live, and the tabs (Live, Predict,
  Chat, Ask AI, Table, Scorecard) all work.
- Confirm the first request after a long quiet period takes up to a minute
  (Render free cold start) and later requests are fast.

In Render → **Logs** after boot you should see lines like:

```text
Krikbuzz API listening on http://localhost:10000
  simulator: on (one ball every 2000ms)
  realtime bus: memory
  LLM: groq+gemini / openai/gpt-oss-20b+gemini-3.5-flash-lite
  admin: admin@krikbuzz.dev
```

If the LLM line starts with `template engine`, no usable provider key was
found — the app still works, using its grounded templates.

---

## 5a. CI/CD pipeline (GitHub Actions → Render)

`.github/workflows/ci.yml` runs on every push to `master`, every pull request
targeting `master`, and manual dispatch:

1. **Verify job** (Node `22.22.0`, pnpm pinned from `packageManager`):
   - `pnpm install --frozen-lockfile`
   - `pnpm -r typecheck`
   - `pnpm test` (98 tests across shared, API on in-memory PGlite, and web)
   - `pnpm build` (API bundle + Vite web client)
   - starts the production server (`node apps/api/dist/index.js` with
     in-memory PGlite and LLM template mode), checks `/api/health`, `/` and
     `/match/demo`, runs `scripts/smoke.mjs` (28 contract checks) and
     `scripts/fanout-50.mjs` (50 WebSocket fans, one live ball under 1 s).
2. **Deploy (CD)**: `render.yaml` uses `autoDeployTrigger: checksPass`, so a
   push to `master` is deployed by Render only when the CI workflow succeeds.
   Pull requests never deploy.
3. **Keep-alive**: `.github/workflows/keepalive.yml` runs independently every
   10 minutes and skips cleanly until `APP_URL` is set (see section 6).

Check the pipeline locally before pushing:

```bash
pnpm -r typecheck && pnpm test && pnpm build
# then follow the production smoke steps in section 5
```

After pushing, watch or re-run the workflow from the CLI:

```bash
gh run list --workflow ci.yml --limit 5
gh run watch "$(gh run list --workflow ci.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
gh workflow run ci.yml
```

Render's free plan includes build pipeline minutes; the CI runner is separate
and free for public repositories.

---

## 6. Keep-alive every 10 minutes (so Render does not sleep)

Render spins a free web service down after **15 minutes** without inbound
traffic. A scheduled ping to `/api/health` every **10 minutes** stays well
inside that window even when GitHub delays a run by a few minutes. The health
route is intentionally cheap and does not query the database.

### How it works

- `.github/workflows/keepalive.yml` runs on the cron schedule `*/10 * * * *`
  (UTC) and can also be started manually with **Run workflow** (the optional
  `app_url` input overrides the repository variable for that run).
- It checks out only `scripts/keepalive.mjs` and runs it with Node 22 using the
  repository variable `APP_URL`.
- If neither the variable nor the manual input is set (for example before the
  first deployment), the job logs an Actions notice and succeeds instead of
  failing every 10 minutes. Once `APP_URL` is configured, it pings normally.
- `scripts/keepalive.mjs` sends `GET <APP_URL>/api/health` with a 25-second
  timeout, one caller, `cache-control: no-store`, and expects HTTP 200 with
  JSON `{"status":"ok"}`. On failure it retries once after 5 seconds, then
  exits non-zero so the Actions run is visibly marked failed.
- Tune locally with `KEEPALIVE_TIMEOUT_MS`, `KEEPALIVE_ATTEMPTS` and
  `KEEPALIVE_RETRY_DELAY_MS` if needed.

### Set it up

1. In GitHub open the repository → **Settings → Secrets and variables →
   Actions → Variables → New repository variable**.
   - Name: `APP_URL`
   - Value: your service root URL, e.g. `https://krikbuzz-live.onrender.com`
     (no trailing slash required; a path prefix is supported if you ever need
     one).
   - Use a **variable**, not a secret — the URL is public and visible in logs.
2. Or with the GitHub CLI:

   ```bash
   gh variable set APP_URL --repo aayusharyaiam/krikbuzz --body https://krikbuzz-live.onrender.com
   ```

3. Trigger a test run: repository **Actions** tab → **Keepalive** → **Run
   workflow**. A healthy run logs:

   ```text
   [keepalive] 2026-12-21T08:04:59.845Z https://krikbuzz-live.onrender.com/api/health -> 200 412ms (attempt 1/2)
   ```

4. Local dry run against any deployment:

   ```bash
   APP_URL=https://krikbuzz-live.onrender.com pnpm keepalive
   # or: node scripts/keepalive.mjs https://krikbuzz-live.onrender.com
   ```

### Caveats and the external-monitor fallback

- **GitHub schedules are best-effort.** Runs can be delayed during busy periods
  (occasionally by 5–15 minutes), which can be enough for Render to spin down
  if a delay follows a slow previous run. Scheduled workflows also only run on
  the default branch and are disabled on forks until enabled.
- **Actions minutes:** scheduled workflows are free on public repositories.
  If you make this repository private, ~144 runs a day (each rounded up to a
  billed minute) would exceed the 2,000 free minutes per month on GitHub Free,
  so use an external monitor instead.
- **Fallback / stricter option:** add a free external monitor such as
  [cron-job.org](https://cron-job.org) or
  [UptimeRobot](https://uptimerobot.com) hitting
  `https://YOUR-SERVICE.onrender.com/api/health` every **5 minutes** (both have
  free tiers, no card). This does not depend on GitHub Actions scheduling and
  survives missed runs. Running it alongside or instead of the GitHub workflow
  is harmless — health checks are read-only.
- The keep-alive only prevents Render from sleeping. If Render suspends the
  workspace for exceeding 750 instance hours, or the database suspends for
  quota, pings will fail until the quota resets.

---

## 7. AI behaviour and quotas

Free LLM tiers are small, and the simulator never stops. Krikbuzz spreads the
quota so every feature keeps working:

- **Ordered failover.** `LLM_PROVIDERS=groq,gemini` resolves to
  `groq:openai/gpt-oss-20b` then `gemini:gemini-3.5-flash-lite` when both keys
  are present. The first provider is primary; the next is used automatically
  when the first fails, times out, or is rate-limited.
- **Cooldowns.** A rate-limited or failing provider is skipped for a cooldown
  that honours `Retry-After` headers and provider reset hints (Groq
  "try again in …s", Gemini `retryDelay`, compound `x-ratelimit-reset-*`
  headers), or 60 seconds by default (`LLM_COOLDOWN_MS`). No failed request is
  retried in a tight loop.
- **Background rationing.** Per-ball commentary and innings summaries are
  background calls. With `LLM_BACKGROUND_INTERVAL_MS=120000`, at most one
  background call is made every two minutes (about 720 a day) across the whole
  process; the remaining balls get the instant grounded template line. Set
  `15000` for a short demo with more AI commentary, or `0` to disable
  rationing (not recommended on free quotas).
- **Interactive calls are never rationed.** "Ask the match" rephrasing and
  chat moderation always try the LLM chain first.
- **Grounded fallback.** When every provider is unavailable or over quota:
  commentary and summaries use deterministic templates built from the stored
  ball; Ask classifies the question with rules and answers from stored facts
  (refusing out-of-scope questions); chat still runs the instant heuristic
  moderation filter, and the LLM "SAFE/ABUSE" check is skipped (messages are
  allowed through the heuristic). Nothing in the app stops working.
- **Timeouts.** `LLM_TIMEOUT_MS=12000` because Gemini 3.5 Flash-Lite can take
  around 6 seconds. Groq's `gpt-oss-20b` runs with low reasoning effort for
  fast one-line labels and commentary.
- **Turning AI off entirely:** clear both keys (or set `LLM_PROVIDERS` to an
  empty value). The logs will show `template engine`; all endpoints behave
  the same with template output.

Operational note: `LLM_BACKGROUND_INTERVAL_MS` is process-wide, so one Render
instance produces at most ~720 background LLM calls a day while the simulator
runs. That leaves plenty of free quota for fan-triggered Ask and chat
moderation. Check provider consoles if you see template-only answers; the
Render logs never print API keys.

---

## 8. Storage, retention and scaling notes

- **Postgres schema and data** live entirely in `DATABASE_URL`; Render's local
  filesystem only holds the built code. If `DATABASE_URL` is missing, the app
  starts anyway on an embedded PGlite file under the service's ephemeral disk
  and **data will reset on every deploy, restart or spin-down**. Always check
  `DATABASE_URL` first if data seems to vanish.
- **Ball history retention:** on each cycle rollover the store keeps the most
  recent **5 cycles** of deliveries (about an hour of play) and deletes older
  ball rows. This keeps the `balls` table — the only table written every two
  seconds — at roughly a few thousand rows instead of tens of thousands per
  day. Sequence numbers continue from the retained maximum, reconnect replay
  by `since` keeps working, and users, predictions, chat messages and innings
  summaries are kept across cycles.
- **Free database sizes:** 500 MB on Supabase Free, 1 GB on Neon Free. With
  ball retention in place, normal demo usage stays tiny; watch the provider
  dashboard if you run large fan-out tests or many accounts.
- **Single instance only.** Render Free runs one instance, which is exactly
  what the in-process simulator, in-memory WebSocket hub and chat rate limiter
  assume. Do not scale to multiple instances without enabling `REDIS_URL`
  (the Redis bus is implemented but not runtime-tested in this repo) and
  electing a single simulator leader.
- **No Redis needed on Render Free.** The realtime bus stays `memory`; the
  server logs `realtime bus: memory`.

---

## 9. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Build fails at `corepack enable` or `pnpm install` | Corepack could not fetch pnpm, or lockfile mismatch | Re-run the deploy; if it persists, replace the build command with `npm install -g pnpm@12.28.0 && pnpm install --frozen-lockfile --prod=false && pnpm build`. Do not remove `--prod=false`. |
| Deploy is Live but pages show 502 / connection refused | Start command failed, or Render has not finished binding the port | Check Render logs for `Krikbuzz API listening`; confirm start command is `node apps/api/dist/index.js`; do not hard-code `PORT`. |
| `/api/health` returns 200 but `/api/matches` returns 500 | Database unreachable, suspended for quota, or wrong credentials | Check logs for Postgres errors. Neon: compute may be suspended (SQLSTATE 53000) for the month; Supabase: wrong password, missing `sslmode=require`, or IPv6 issue — try the session-pooler URI. Replace `DATABASE_URL` and redeploy. |
| Data resets after every deploy or spin-down | `DATABASE_URL` is empty, so the app used embedded PGlite on ephemeral disk | Set `DATABASE_URL` in Render and redeploy. Check `/api/matches` returns persisted users/matches. |
| First visit after a quiet period takes ~1 minute | Free service was spun down (no traffic for 15 minutes) | Expected cold start. Confirm the Keepalive workflow is enabled, `APP_URL` is set on the repository, and recent runs are green; consider a 5-minute external monitor. |
| Keepalive run is green but logs `Keepalive skipped` | `APP_URL` is not configured yet | Expected before the first deployment. Create an **Actions variable** named `APP_URL` (Settings → Secrets and variables → Actions → Variables), or run **Keepalive → Run workflow** with the `app_url` input. |
| CI workflow fails in `pnpm install` | Lockfile out of date with a `package.json` change | Run `pnpm install` locally and commit the updated `pnpm-lock.yaml`. |
| CI workflow fails in smoke or fan-out | A real regression or a slow/flaky runner | Open the failed step log; reproduce locally with the commands in section 5a. |
| Render does not deploy after a push | CI is still running, failed, or `autoDeployTrigger` is not `checksPass` | Check the GitHub Actions **CI** run for the commit; once green Render starts deploying (or use **Manual Deploy** in Render). |
| Keepalive logs `HTTP 503` or a loading page | Service is mid-cold-start or restarting | The script retries once after 5 seconds. If it persists, the service may have hit Render's 750 instance hours or failed a deploy — check the Render dashboard. |
| AI answers look like templates / logs show `template engine` | No provider keys, invalid keys, or all providers cooling down after quota errors | Add or rotate `GROQ_API_KEY` / `GEMINI_API_KEY` in Render, confirm the boot log line shows `groq+gemini / …`, and wait for the cooldown (default 60s). Templates are the designed fallback. |
| Ask refuses a normal cricket question | Question is outside the stored match data (other tournaments, seasons, predictions, chit-chat) | Expected: Ask only answers from stored match facts and refuses out-of-scope questions without inventing numbers. |
| `POST /api/matches/demo/simulate` returns 403 | Logged in as a fan | Log in with the seeded admin email (`ADMIN_EMAIL`) and `ADMIN_PASSWORD` set on Render. |
| WebSocket does not connect behind a proxy | Wrong scheme | Use `wss://YOUR-SERVICE.onrender.com/ws?matchId=demo&since=0`; TLS is terminated by Render. The browser client derives this from the page URL automatically. |
| Render dashboard shows "Suspended" for the workspace | 750 free instance hours used up, or bandwidth limit hit | Wait until the next month or upgrade the workspace/remove other free services. Keeping one service awake uses almost the full 750 hours. |

---

## 10. Post-deploy checklist

- [ ] `render.yaml` applied on Render (Free plan, Oregon, `master`) with build
      and start commands unchanged.
- [ ] `DATABASE_URL` points at Supabase (for 24/7) or Neon; `JWT_SECRET` is
      Render-generated; `ADMIN_PASSWORD` is not the development default.
- [ ] Optional `GROQ_API_KEY` / `GEMINI_API_KEY` added; boot log shows the
      expected providers, or `template engine` if running without AI.
- [ ] `GET https://YOUR-SERVICE.onrender.com/api/health` returns
      `{"status":"ok"}` and `/api/matches/demo` returns live state.
- [ ] **Actions → CI** is green on `master`; Render deploys only after a green
      CI run (`autoDeployTrigger: checksPass`).
- [ ] `BASE_URL=https://YOUR-SERVICE.onrender.com pnpm smoke` passes with the
      admin credentials you set.
- [ ] GitHub repository variable `APP_URL` is set; **Actions → Keepalive →
      Run workflow** succeeds; runs continue every 10 minutes.
- [ ] Optional: a 5-minute external monitor (cron-job.org / UptimeRobot) pings
      `/api/health` as a fallback to GitHub's best-effort schedule.
- [ ] Browser check on phone and desktop: live score updates, tabs work,
      signup/login, prediction, chat and Ask AI all function.
- [ ] Free-tier usage checked in Render (instance hours, bandwidth) and the
      database console (storage/compute) so there are no surprises mid-month.

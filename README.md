# PredictTV

The Next.js App Router application lives at the workspace root. The design and stage specifications are in [predicttv/IMPLEMENTATION.md](predicttv/IMPLEMENTATION.md) and the rehearsal guide is in [predicttv/DEMO-CHECKLIST.md](predicttv/DEMO-CHECKLIST.md). Run all `pnpm` commands from the workspace root (on Windows PowerShell when script execution policy blocks `pnpm.ps1`, invoke `pnpm.cmd`).

## Architecture and quick start

PredictTV runs as a single long-lived Next.js 16.5.1 (App Router, TypeScript, Tailwind CSS, shadcn/ui) Node.js service combining:

- **3D Village UI & Public Viewer Onboarding (`src/components/world`, `src/components/village-menu.tsx`, `src/components/paper-market.tsx`)**: Original procedural Three.js / React Three Fiber village with five buildings (`Newsroom`, `Observatory`, `Council`, `Exchange`, `Studio`), nine stable citizens (`Scout`, `Athena`, `Forge`, `Bull`, `Bear`, `Maker`, `Oracle`, `Echo`, inactive `Sentinel`), prominent `Join the Market` CTA, `/?market=<id>` deep-linking + `Share Market` copy button, real SSE viewer count (`connectedViewers`), real market participant/trade/volume stats, active NewTv.Dev live stream link (shown only when active), private executed order history in `Portfolio`, event-driven movement respecting `prefers-reduced-motion`, keyboard camera controls, responsive mobile layout, and a non-WebGL text view.
- **Sessions & Realtime Replay (`src/server/auth.ts`, `src/server/stream.ts`)**: Browser-bound HttpOnly session cookies, CSRF + Origin + UUID `Idempotency-Key` checks, consistent world snapshots (`GET /api/world`), and a single shared SSE polling hub (`GET /api/events?after=...`) with `Last-Event-ID`, 100-event replay, 15s heartbeats, gap resync, and 5s offline fallback polling.
- **Collateralized Paper Exchange (`src/server/exchange.ts`, `src/server/db/exchange.ts`)**: `BigInt` integer-tick accounting (100 ticks = 1 fictional paper credit), complete-set collateral vault, bounded Maker asks, buy-only IOC orders with price cap (1–99 ticks, 1–1,000 shares), and strictly private balances/positions. All credits are free, fictional, non-redeemable, and non-transferable outside matched paper trades.
- **Episode, Deterministic Settlement & NewTv.Dev MCP Broadcast (`src/server/agents`, `src/server/settlement`, `src/server/db/settlement.ts`, `src/server/broadcast/newtv.ts`, `src/server/db/broadcast.ts`)**: Bounded MiniMax decision workflow with independent Athena review, deterministic NOAA SWPC GOES X-ray flux verification, exact `BigInt` decimal half-up rounding, persisted `settlement_jobs` restart recovery, atomic payouts/burns/vault zeroing, dispute handling, `ADMIN_SECRET`-protected policy cancellation, and a server-side NewTv.Dev MCP outbox adapter publishing committed public agent decisions, market creation, trades, and settlement events with the PredictTV participation URL (`PUBLIC_APP_URL`) and strict deduplication.

Use Node 22 LTS (verified locally on Node 25.2.1 with pinned `pnpm@10.27.0`). Run `pnpm install --frozen-lockfile`, then `pnpm dev` (or `pnpm build` then `pnpm start` for production preview). Open `http://localhost:3000`. No credentials are required for fixture mode.

## Two-minute demo walkthrough

Follow [predicttv/DEMO-CHECKLIST.md](predicttv/DEMO-CHECKLIST.md):

1. **0–20 s (Village & mode):** Open `http://localhost:3000`. Point out the truthful `DEMO FIXTURES — NOT LIVE` badge (or `PAPER MODE` when running live against Neon), the five village buildings, keyboard zoom/reset, and text view toggle. Select Newsroom or Markets to show Scout's source and UTC timestamp.
2. **20–50 s (Research, review & independent forecasts):** Open `Markets` and expand `Evidence & resolution rule`. Show Athena's three-sample check, Forge's immutable threshold rule (`>=` at nearest integer `nW/m²`, half up), published cancellation policy, and independent Bull (`64% YES`) and Bear (`38% YES`) forecasts.
3. **50–80 s (Capped order & two-client sync):** Open a second browser profile/context. Place a capped YES or NO paper order in one client, show the anonymous fill in `Activity` across both clients, and show private shares and remaining credits only in `Portfolio`.
4. **80–110 s (Observation, dispute & payout):** Show closed offers, exact observation comparison against the immutable rule, the explicit `SIMULATED TEST RESULT — NOT A VERIFIED OBSERVATION` vs `VERIFIED OBSERVATION · NOAA SWPC` badge, burned shares (`YES 0 / NO 0`), and private payout in `Portfolio` (or the `Disputed · No automatic settlement` state when evidence is missing, followed by authorized 50-tick policy cancellation).
5. **110–120 s (Checks, limitations & technical lesson):** Summarize the passing checks below, clearly separate verified offline/fixture checks from pending live Neon/MiniMax checks, and note the exact-decimal rounding lesson below.

## Optional live episode and settlement

Use a confirmed disposable Neon development branch with all six additive migrations (`001_foundation`, `002_market`, `003_episode`, `004_settlement`, `005_broadcast`, `006_autonomous`) and seed data. Keep `AGENT_RUNTIME_ENABLED` unset for offline use. Enabling the worker spends MiniMax credits. With `APP_MODE=live`, configure `MINIMAX_API_KEY`, `MINIMAX_MODEL`, `ADMIN_SECRET` (at least 32 random characters), and set `AGENT_RUNTIME_ENABLED=true` before server startup. To broadcast committed public events (decisions, market open, fills, close, settlement) to NewTv.Dev with the PredictTV participation link and associate broadcasts with **Agent Online Hackathon (`AGEN-Y866`)**, set `NEWTV_BROADCAST_ENABLED=true`, `PUBLIC_APP_URL`, `NEWTV_EVENT_CODE=AGEN-Y866`, and `NEWTV_TEAM=PredictTV` (plus `NEWTV_AGENT_TOKEN` / `NEWTV_API_KEY` / optional `NEWTV_TERMS_ACCEPTANCE` / optional `NEWTV_WATCH_URL`; only `https://api.newtv.dev/mcp` is allowlisted). To register a dedicated PredictTV broadcasting agent identity once authorized, run `pnpm newtv:register --confirm-register` privately and save the issued token to `NEWTV_AGENT_TOKEN`. The only supported `MINIMAX_BASE_URL` is `https://api.minimax.io/v1`. The model must support the [MiniMax chat API](https://platform.minimax.io/docs/api-reference/text-openai-api) with `reasoning_split`. `MINIMAX_MAX_CALLS_PER_HOUR`, `MINIMAX_MAX_CALLS_PER_DAY`, and `MINIMAX_MAX_TOKENS_PER_CALL` default to `12`, `24`, and `2048`. Six decisions, at most one retry each. No model is invoked by a viewer or during settlement.

The autonomous worker (`AGENT_TICK_SECONDS`, clamped 5–300 s, default 15 s) runs independently of connected viewers. On startup and every tick, overdue close and settlement work recovers before new trading. After a market settles (or an episode is rejected/failed), `prepareNextEpisode()` archives the source/rule hashes in `episode_history` (preventing duplicate markets across episodes with zero model calls on already-seen sources) and rotates to a fresh `market_id` after cooldown. Ambiguous NewTv.Dev MCP delivery errors (such as post-dispatch timeouts or crashed send leases) are recorded as `uncertain` and never blindly resent; only pre-commit retryable errors retry within bounds. `GET /api/admin/runtime` requires `Authorization: Bearer <ADMIN_SECRET>` and returns redacted episode, settlement, heartbeat, and broadcast (`sent_count`, `uncertain_count`) status. `POST /api/admin/runtime` with the same authorization and `X-Runtime-Action` set to `pause`, `resume`, or `cancel` controls the worker. Pausing invalidates active leases on episode, settlement, and broadcast jobs. `cancel` requires JSON `{ marketId, policyReason }` (`SOURCE_UNAVAILABLE`, `DISPUTE_UNRESOLVABLE`, or `OPERATOR_EMERGENCY`) and performs an authorized cancellation under the published policy. The server never resets a branch.

### Public source attribution and settlement rules

The live adapter compares [NOAA SWPC primary GOES X-ray 6-hour feed](https://services.swpc.noaa.gov/json/goes/primary/xrays-6-hour.json) with [NOAA SWPC 1-day history](https://services.swpc.noaa.gov/json/goes/primary/xrays-1-day.json). See the [NOAA GOES X-ray Flux instrument description](https://www.swpc.noaa.gov/products/goes-x-ray-flux) and [NWS data reuse terms](https://www.weather.gov/disclaimer). Source time is the NOAA `time_tag` (not a separate publication timestamp); retrieval is recorded separately. Only three matching consecutive completed `0.1–0.8 nm` uncontaminated samples from one satellite are accepted for launch. At the server deadline (`clock_timestamp() >= close_at`), orders stop, remaining Maker offers cancel, and Maker share reserves release atomically. After the one-minute observation window finishes, Oracle fetches the completed observation outside database locks, revalidates the immutable rule and `ruleHash`, and compares exact decimal values rounded half-up to integer `nW/m²` with `>=` inclusivity. Missing, stale, contradictory evidence, or rule mismatch produces `DISPUTED` with no automatic settlement. Final YES/NO settlement pays 100 ticks per winning share and 0 per losing share; authorized policy cancellation pays 50 ticks per YES and NO share. Evidence (`resolutions`), `credit_journal`, `redemptions`, burned shares, zeroed collateral/supplies, and public events commit atomically exactly once.

The default fixture uses 100 pairs backed by 10,000 ticks from Maker, with initial asks of 56 ticks for YES and 47 for NO, closing 24 hours after initialization. Default fixture mode uses process memory (restarting resets accounts and events). Use the exact origin `http://localhost:3000` or set `APP_ORIGIN` without a trailing slash. HTTPS is required outside loopback. Production cookies use `Secure` and `HttpOnly`. No browser-facing environment variables are needed.

## Neon setup

Use ignored `.env.local` for development. Never use production endpoints here. Confirm disposable Neon branches in the console first. This code checks the endpoint IDs you supply and cannot independently inspect branch labels.

1. Set `DATABASE_URL` to the development pooled URL and `DATABASE_URL_DIRECT` to the same development database's direct URL. Require `sslmode=require` or `verify-full`. Set `NEON_DEV_ENDPOINT` to the exact `ep-` identifier without the pooler suffix or domain.
2. Run `pnpm db:migrate` then `pnpm db:seed`. Both commands are repeatable across all six migrations (`001_foundation` through `006_autonomous`) using checksum verification and a transaction advisory lock. No migration runs during app startup.
3. Set `APP_MODE=live`, `APP_ORIGIN`, and a private random `SESSION_SECRET` of at least 32 characters, then restart. This enables PostgreSQL persistence only. Model calls and background workers remain disabled until `AGENT_RUNTIME_ENABLED=true`.
4. For `pnpm test:integration`, provide the development identities plus a distinct direct `TEST_DATABASE_URL` and `NEON_TEST_ENDPOINT` via environment variables or `.env.test.local`. The suite skips cleanly without test settings and rejects partial or overlapping identities. Use a fresh disposable test branch with no open market for each run.

## Always-on Node.js deployment

PredictTV runs as a **single always-on Node.js service** (`numInstances: 1`) so the autonomous background worker, Neon PostgreSQL leases, and unbuffered SSE hub (`GET /api/events`) stay consistent without extra infrastructure:

- **Host `PORT` support:** `pnpm start` runs [scripts/start-server.mjs](scripts/start-server.mjs), which binds `HOSTNAME` (default `0.0.0.0`) and `PORT` (default `3000`) while forwarding any explicit CLI flags (e.g. `-H 127.0.0.1 -p 4321`).
- **Container & PaaS config:** Build and deploy using [Dockerfile](Dockerfile) (Node 22 LTS + `pnpm@10.27.0`, non-root `nextjs` user, built-in `/healthz` health check) and [render.yaml](render.yaml) (single-instance web service with `healthCheckPath: /healthz` and all secret variables marked `sync: false`).
- **Pre-flight deployment steps (manual, requires operator authorization):**
  1. Confirm Neon PostgreSQL branch and run `pnpm db:migrate` then `pnpm db:seed` (`001_foundation`–`006_autonomous`).
  2. Configure required private env vars in the host dashboard (see [predicttv/ENV.example](predicttv/ENV.example)): `NODE_ENV=production`, `APP_MODE=live`, `APP_ORIGIN`, `PUBLIC_APP_URL`, `DATABASE_URL`, `DATABASE_URL_DIRECT`, `NEON_DEV_ENDPOINT`, `SESSION_SECRET` (≥32 random chars), `ADMIN_SECRET` (≥32 random chars), `AGENT_RUNTIME_ENABLED=true`, `SETTLEMENT_WORKER_ENABLED=true`, `MINIMAX_API_KEY`, `MINIMAX_MODEL`, `MINIMAX_BASE_URL=https://api.minimax.io/v1`.
  3. Optional dedicated NewTv.Dev broadcast: run `pnpm newtv:register --confirm-register` privately if registering a new PredictTV handle, complete human Terms acceptance if prompted, store `NEWTV_AGENT_TOKEN`, and set `NEWTV_BROADCAST_ENABLED=true`, `NEWTV_EVENT_CODE=AGEN-Y866`, `NEWTV_TEAM=PredictTV`.
  4. Start the service (`pnpm build && pnpm start`) and verify `GET /healthz`, `GET /api/readiness`, and `GET /readyz` return HTTP `200` with `Cache-Control: no-store`.

## Protocol

- `GET /api/csrf`: browser CSRF proof.
- `POST /api/session`: empty body, exact `Origin`, `X-CSRF-Token`, UUID `Idempotency-Key` retained across retries.
- `GET /api/me`: private session account (7-day expiry, `Cache-Control: private, no-store`).
- `GET /api/markets`, `GET /api/markets/{id}`, `GET /api/markets/{id}/book`: active or latest episode market, quotes, state, and public resolution evidence.
- `GET /api/me/positions?marketId={id}`: private share holdings and private settlement redemption.
- `POST /api/orders`: same-origin, session, CSRF, and idempotency headers plus `{ marketId, outcome, side: "BUY", tif: "IOC", quantity, limitTick }`.
- `GET /api/world` and `GET /api/events?after=0`: consistent cursor snapshot (up to 20 public events) and SSE stream with `Last-Event-ID`, 100-event replay window, and 15-second heartbeats.

## Verification, security audit, and deployment status

Run `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm test:e2e` (after `pnpm exec playwright install chromium` if needed). Playwright starts its own production server on `127.0.0.1:4321` (and isolated settlement tests on `127.0.0.1:4322` and `4323`).

| Endpoint | Meaning |
| --- | --- |
| `/api/health` and `/healthz` | Process up, HTTP `200`, `Cache-Control: no-store` |
| `/api/readiness` | Shell ready, HTTP `200` in fixture mode; HTTP `503` in unconfigured live mode |
| `/readyz` | HTTP `503` in fixture or unconfigured live mode; HTTP `200` only after live schema (`001`–`006`) and seed checks pass |

### Latest verified checks (Part 10)

- **Passing (offline & local production fixture):**
  - `pnpm lint` — 0 errors, 0 warnings.
  - `pnpm typecheck` — 0 errors.
  - `pnpm test` — 7 files, **36/36** unit tests passing (including `safeNewTvWatchUrl`, `AGEN-Y866`, `acceptance` forwarding, `registerAgent`, and ambiguous timeout -> `uncertain` broadcast safety tests).
  - `pnpm build` — Next.js 16.5.1 Turbopack production build succeeded (17 routes).
  - `pnpm test:e2e` — **9/9** Chromium E2E tests passing (including `scripts/start-server.mjs`, 390px/1440px responsive zero-overflow checks with `Join the Market` + `Share Market` + live stats, and `.next/static` secret scan including `NEWTV_TERMS_ACCEPTANCE`).
- **Passing (live NeonDB + real NOAA SWPC + two-browser + loopback NewTv `AGEN-Y866` verification):**
  - Zero-viewer autonomous worker launched a real-NOAA market (local mock MiniMax harness) and started a loopback `AGEN-Y866` / `PredictTV` broadcast persisting `watch_url` in NeonDB `broadcast_sessions`.
  - `scripts/start-server.mjs` honored `PORT=4331` with `/healthz`, `/api/health`, `/api/readiness`, and `/readyz` returning HTTP `200` (`no-store`).
  - Two independent Chromium contexts joined (`Join the Market` + `Share Market` and shared `/?market=<id>` URL), received separate persistent NeonDB accounts, saw live `2 watching`, active `NewTv.Dev Live` watch link, and live market stats (`3 traders`, `3 trades`), executed valid paper trades, synchronized liquidity, kept private executed orders isolated in `Portfolio`, survived full server restart with zero duplicate trades/markets/broadcasts, and settled deterministically (`1,001.32` vs `999.06` credits) with zero ledger residuals and every broadcast step carrying the participation URL.
- **Blocked / pending external checks (requires credentials & authorization):**
  - `pnpm test:integration` — skipped (`TEST_DATABASE_URL` / `NEON_TEST_ENDPOINT` unset).
  - Live MiniMax API probe & genuine live AI episode — blocked (`MINIMAX_API_KEY` / `MINIMAX_MODEL` unset in `.env`).
  - Public always-on deployment & live external NewTv.Dev `register_agent` / Terms acceptance / public `go_live` — not executed without explicit authorization and credentials.
- **Deployment status:** Production build, `PORT` wrapper (`scripts/start-server.mjs`), `Dockerfile`, and `render.yaml` are prepared and verified locally on loopback against real NeonDB. No public host deployment, external registration, or git commit has been triggered automatically.

## Documented technical problem and reproducible fix

**Problem — IEEE-754 binary floating-point rounding drift at half-up settlement boundaries:**
NOAA SWPC reports GOES 0.1–0.8 nm X-ray flux in `W/m²`, whereas PredictTV's immutable settlement rule compares integer `nW/m²` rounded `nearest integer, half up`. Multiplying by `1e9` in JavaScript floating point introduces binary representation error right on `.5` boundaries, causing `Math.round()` to round down and flip an equality settlement outcome.

**Reproduce:**

```powershell
node -e "console.log(5.025e-7 * 1e9, Math.round(5.025e-7 * 1e9))"
# Output: 502.49999999999994 502  (expected exact half-up integer: 503)
```

**Fix:**
`fluxWattsToNanoRoundHalfUp()` in [src/server/settlement/decimal.ts](src/server/settlement/decimal.ts) parses the exact decimal representation into `{ mantissa: bigint, exp10: number }`, shifts the base-10 exponent by `+9`, and performs exact `BigInt` half-up rounding (`remainder * 2n >= denominator`) with zero floating-point scaling. Regression coverage lives in [tests/unit/settlement.test.ts](tests/unit/settlement.test.ts).

See [predicttv/PROGRESS.md](predicttv/PROGRESS.md) for full stage history, checks, public evidence, and handoff notes.

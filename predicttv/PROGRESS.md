# Progress / handoff

## Fresh start for PredictTV · December 13, 2026

The current Next.js application is in the workspace root by request. Run package commands there. The planning folder remains separate.

| Part | Fresh build | Status |
|---|---|---|
| 01 | Next.js App Router and shadcn/ui init | Verified locally |
| 02 | Neon, sessions and realtime replay | Live Neon verified |
| 03 | Paper market | Live Neon concurrent trading verified |
| 04 | 3D village | Verified (isometric town + agent communication) |
| 05 | MiniMax episode | Fixture verified, live MiniMax credentials pending |
| 07 | Settlement | Live Neon atomic settlement verified |
| 08 | Rehearsal and evidence | Live Neon + MCP outbox verified, MiniMax/host pending |
| 09 | Autonomous live runtime | Live Neon + NOAA cycle verified; MiniMax/NewTv creds pending |
| 10 | Public participation & NewTv integration | Live Neon 2-browser + deploy config verified; MiniMax/host/NewTv auth pending |
| 11 | Advanced prediction market trading | Two-sided CLOB, GTC/IOC, cancel, P&L, AI trading & 007 verified; MiniMax/host/NewTv auth pending |

## Fresh build log

### NewTv.Dev Live Stream Arena · December 13, 2026 (UTC)

- Implemented the first playable slice of the **"Interactive entertainment layer for NewTv.Dev"** vision without disturbing existing NOAA markets, NeonDB schema, or E2E flows:
  - Added [src/shared/streams.ts](file:///e:/frontend/predicttv/src/shared/streams.ts) & [src/server/broadcast/streams.ts](file:///e:/frontend/predicttv/src/server/broadcast/streams.ts): read-only allowlisted JSON-RPC client calling NewTv.Dev's public `live_streams` tool (`https://api.newtv.dev/mcp`, 15s cache, secret-scrubbed fields via `assertSafePublicText()`, `https://newtv.dev/w/<id>` validation, truthful fixture snapshots in fixture mode) + deterministic stream-prediction rule generator & oracle (`NEXT_CHECK_PASS`, `ERROR_RECOVERY`, `STEP_MILESTONE`) with honest historical pass rates derived strictly from real `checks.passed` / `checks.failed`.
  - Added `GET /api/streams` (`src/app/api/streams/route.ts`) and `POST /api/streams/[id]/check` (`src/app/api/streams/[id]/check/route.ts`).
  - Added `src/components/stream-arena.tsx` and wired a crisp `Exchange Market` | `NewTv.Dev Streams` tab toggle into `Markets` (`src/components/village-menu.tsx`, `src/components/world/world.css`, supporting `/?streams=1` deep links) with `Predict YES` / `Predict NO`, `Verify outcome`, and direct `Watch ↗` links.
  - Added `tests/unit/streams.test.ts` (3 unit tests covering scrubbing, deterministic YES/NO/PENDING/DISPUTED evaluation across all 3 templates, and MCP JSON-RPC parsing).
- **Verified results:**
  - `pnpm.cmd lint` (0 errors, 0 warnings), `pnpm.cmd typecheck` (0 errors), `pnpm.cmd test` (9 files, **43/43** unit tests), `pnpm.cmd build` (20 routes).
  - Live `https://api.newtv.dev/mcp` + Chromium verification (`verify-live-streams.ts`, 2/2 passed): fetched 3 real live NewTv.Dev streams (including `predicttv`: 143 passed / 2 failed, 543 steps), rendered `LIVE NEWTV.DEV STREAMS` via `/?streams=1`, locked `Predict YES`, and verified live deterministic Oracle outcome.
  - Submitted `"PredictTV — The interactive entertainment layer for NewTv.Dev"` for team `PredictTV` at Agent Online Hackathon via NewTv.Dev hook.

### Part 11 · Advanced prediction market trading · December 13, 2026 (UTC)

- **Changed files & additive migration (`007_orderbook.sql`):**
  - `src/server/db/migrations/007_orderbook.sql` (new additive migration): drops single-seller `one_offer` unique index, adds `seq` (strict price-time priority identity), `tif` (`IOC` | `GTC`), and `reserved_ticks` to `orders`, adds book & open-order partial indexes, replaces `trades` single-fill PK (`buy_order_id`) with multi-fill identity PK `id` while preserving append-only immutability, and adds `realized_pnl_ticks` to `positions`. Registered `007_orderbook` in `src/server/db/setup.ts` and `src/server/db/store.ts` (`NeonStore.ready()`).
  - `src/shared/contracts.ts`, `src/shared/market.ts`, `src/shared/episode.ts`: added `ORDER_CANCELLED` & `SENTIMENT_SHIFT` event types, `orderSchema` (`BUY`/`SELL`, `IOC`/`GTC`), `orderBookSchema` (bids/asks/spread/lastPrice/depth/stale), `publicTradeSchema`, `openOrderSchema`, `cancelReceiptSchema`, `pnlSchema` (`realizedTicks`, `unrealizedTicks`, explicit `markSource` including `UNAVAILABLE`), and `agentTradeActionSchema` (`ABSTAIN` | `PLACE` | `CANCEL`).
  - `src/server/exchange.ts`, `src/server/db/exchange.ts`, `src/server/db/settlement.ts`, `src/server/store.ts`: built full two-sided CLOB matching in both `DemoExchange` and `PgExchange` with strict price-time priority (`(limit_tick, seq)`), multi-level partial fills, resting GTC credit/share reserves (`credit_journal` `RESERVE`/`CANCEL_REFUND`/`CLOSE_REFUND`), self-trade prevention (`SELF_TRADE`), naked-short & overdraft rejection (`INVENTORY`/`FUNDS`), idempotent replays & cancels, bounded credit-backed Maker two-sided quoting (`quoteMaker()`), average-cost realized P&L + honest mark-to-bid/last-trade/unavailable unrealized P&L, atomic cancellation & reserve refund of ALL resting BUY and SELL orders across ALL participants in `closeMarket()` before settlement, and strict allowlisted `publicEvent()` projection including `SENTIMENT_SHIFT` (`>= 3` tick actual execution moves).
  - `src/server/market-api.ts`, `src/app/api/orders/[id]/route.ts`: extended `POST /api/orders` for `BUY`/`SELL` + `IOC`/`GTC`, added authenticated `DELETE /api/orders/[id]` order cancellation, and exposed full order-book depth + recent trades on `GET /api/markets/[id]/book`.
  - `src/server/agents/episode.ts`, `src/server/agents/model.ts`, `src/server/agents/worker.ts`: added bounded `agentTradeDecision()` and `runAgentTradingRound()` allowing Bull and Bear to `BUY`, `SELL`, place `GTC`/`IOC` limit orders, `CANCEL` own orders, or `ABSTAIN` through the exact same `PgExchange` rules as humans, enforcing balance, inventory, exposure (max 20 shares/outcome, max 2 open orders), and hourly/daily MiniMax model-call limits.
  - `src/server/broadcast/newtv.ts`: filtered minor order-book churn (`ORDER_PLACED` & `ORDER_CANCELLED` excluded from NewTv.Dev broadcasts) while publishing meaningful trades, `SENTIMENT_SHIFT` milestones, AI decisions, and market closing/settlement with the participation URL and `uncertain` delivery safety intact.
  - `src/components/paper-market.tsx`, `src/components/village-menu.tsx`, `src/components/world/world.css`, `playwright.config.ts`: upgraded `Markets` & `Portfolio` (preserving the 3D village) with `Buy`/`Sell` & `Marketable (IOC)`/`Limit (GTC)` selectors, live bid/ask/spread display, clickable depth ladder (`Book`), `Trades`, actual-execution SVG `Chart` (zero artificial data), `Open` orders with one-click `Cancel`, reserved credits/shares display, Realized & Unrealized P&L (identifying unavailable marks clearly), and transient fetch retry resilience.
  - `tests/unit/orderbook.test.ts`: added 4 comprehensive unit tests covering price-time priority, multi-level partial fills, human-to-human & agent matching, P&L, cancel refunds, naked-short/balance/STP/idempotency protections, settlement with outstanding orders, and NewTv broadcast filtering.
- **Executed checks & actual results (Windows PowerShell via `pnpm.cmd`; zero secrets printed):**
  - **Offline & local production fixture checks:**
    - `pnpm.cmd lint`: passed (0 errors, 0 warnings).
    - `pnpm.cmd typecheck`: passed (0 errors).
    - `pnpm.cmd test`: passed (8 files, **40/40** unit tests).
    - `pnpm.cmd build`: passed (Next.js 16.5.1 Turbopack production build, 18 routes including `DELETE /api/orders/[id]`).
    - `pnpm.cmd test:e2e`: passed (**9/9** Chromium E2E tests, 2.1m; verified 390px & 1440px responsive layout with zero overflow, keyboard/text-view accessibility, and `.next/static` secret scan).
  - **Live NeonDB + real NOAA SWPC + two-browser + AI order-book verification (`verify-part11-orderbook.ts`, 5/5 passed):**
    - Applied `007_orderbook` migration twice (repeatable) + `seed()` on live NeonDB; `NeonStore.ready() === true`.
    - Launched real-NOAA episode (using a clearly labeled local mock MiniMax harness since `MINIMAX_API_KEY`/`MINIMAX_MODEL` are unset); verified Maker posted bounded two-sided quotes (`YES 52t bid / 56t ask`, spread `4t`).
    - Verified two independent Chromium sessions trading against each other (`Browser A` bought `5 YES @ 56t`, posted resting `SELL 3 YES @ 54t`; `Browser B` saw tightened `2t` spread and placed `BUY 5 YES GTC @ 54t` -> partial fill of 3 + 2 resting) + Bull AI agent selling `1 YES @ 54t` into Browser B's resting bid + Bear AI agent placing resting `BUY 2 YES @ 53t` + Browser A's realized P&L (`-0.06 cr`) + Browser B clicking `Cancel` and receiving `0.54` credits refund.
    - Verified naked short selling (`INVENTORY`), self-trade prevention (`SELF_TRADE`), idempotent duplicate order replay, and full server restart persistence (`Reserved in open bids: 0.88 credits`, `Open orders (2)`).
    - Verified `closeMarket()` cancelled all outstanding BUY & SELL orders across Browser A, Bear, and Maker (`open_orders === 0`, `res_shares === 0`, `res_ticks === "0"`), deterministic YES settlement conserved 100% of credits, shares, and vault collateral (`balanced`, `res_zero`, `vault_zero`, `shares_zero`), and NewTv outbox skipped `ORDER_PLACED`/`ORDER_CANCELLED` (`0` noisy broadcasts sent) while publishing meaningful trades and settlement.
  - **Blocked / unverified live external actions (not fabricated):**
    - Live MiniMax API forecast & trading round (`MINIMAX_API_KEY` / `MINIMAX_MODEL` unset in `.env`).
    - Public always-on deployment & authorized live external NewTv.Dev `register_agent` / `go_live`.
    - `pnpm test:integration` (separate disposable `TEST_DATABASE_URL` / `NEON_TEST_ENDPOINT` unset).
- **Handoff for Part 12:**
  1. Supply live `MINIMAX_API_KEY` and `MINIMAX_MODEL` in private `.env.local` (or host dashboard) to run one real bounded MiniMax autonomous episode + live `runAgentTradingRound` (Bull/Bear buying, selling, placing limits, cancelling, or abstaining) through real NOAA settlement.
  2. Deploy the single always-on HTTPS Node container (`Dockerfile` + `render.yaml`, `numInstances: 1`) after running `pnpm db:migrate` (`001`–`007`) and `pnpm db:seed`, verify `/healthz` and `/readyz` return `200`, and activate dedicated NewTv.Dev broadcasting (`pnpm newtv:register --confirm-register`, `NEWTV_EVENT_CODE=AGEN-Y866`, `NEWTV_TEAM=PredictTV`) once explicitly authorized.
  3. Optional Part 12 polish: populate the `Leaderboard` sheet from settled `redemptions` / realized P&L (strictly opt-in/anonymous public rankings) and add E2E tests specifically exercising UI limit-order placement & cancellation in fixture mode. No automatic commit or deployment performed.

Suggested commit — `feat: upgrade PredictTV to a two-sided GTC/IOC prediction exchange with order book, P&L, and AI trading`

### Part 10 · Public participation and live NewTv.Dev integration · December 13, 2026 (UTC)

- **Changed files & deployment config (no new database migrations required; reuses `001`–`006`):**
  - `scripts/start-server.mjs`, `package.json`, `Dockerfile`, `.dockerignore`, `render.yaml`, `predicttv/ENV.example`: added cross-platform production start wrapper honoring `PORT` (default `3000`) and `HOSTNAME` (default `0.0.0.0`) while passing through explicit CLI flags (e.g. Playwright `-H`/`-p`); added multi-stage Node 22 LTS + `pnpm@10.27.0` non-root `Dockerfile` with `/healthz` health check and single-instance always-on `render.yaml` blueprint (`numInstances: 1`, `AGEN-Y866`, `PredictTV`, all secrets `sync: false`).
  - `src/server/broadcast/newtv.ts`, `src/server/broadcast/cli.ts`, `src/server/db/broadcast.ts`, `src/server/db/store.ts`, `tests/unit/broadcast.test.ts`, `tests/e2e/shell.spec.ts`: inspected actual NewTv.Dev MCP schemas (`register_agent`, `go_live`, `broadcast_step`, `end_broadcast`); added `NEWTV_HACKATHON_EVENT_CODE = "AGEN-Y866"`, `NEWTV_DEFAULT_TEAM = "PredictTV"`, `NEWTV_TERMS_ACCEPTANCE` (`acceptance` forwarding), strict `safeNewTvWatchUrl()` (`https://newtv.dev/...` allowlist), `HttpNewTvMcpClient.registerAgent()`, explicit opt-in operator CLI `pnpm newtv:register --confirm-register` (refuses external registration without confirmation), and surfaced active `broadcast_sessions.watch_url` (or validated `NEWTV_WATCH_URL`) on `GET /api/world`; added `NEWTV_TERMS_ACCEPTANCE` to `.next/static` secret scan.
  - `src/shared/contracts.ts`, `src/shared/market.ts`, `src/server/store.ts`, `src/server/api.ts`, `src/server/exchange.ts`, `src/server/db/exchange.ts`, `src/lib/village.ts`: exposed real SSE `connectedViewers` (`Hub.size`), real per-market `stats` (`participants`, `trades`, `volumeShares`, `volumeTicks` from `trades JOIN orders` using `t.buy_order_id`), and strictly private per-actor executed `orders` on `GET /api/me/positions`; added SSE-safe metadata refresh in `useVillage()` using functional state updates so incoming SSE events never overwrite refreshed telemetry.
  - `src/components/village-menu.tsx`, `src/components/paper-market.tsx`, `src/components/activity.tsx`, `src/components/world/world.css`: added prominent `Join the Market` CTA button, `/?market=<id>` shareable deep-link auto-open, `Share Market` button (copies canonical public market URL with zero private parameters), live audience stats strip (`watching`, `traders`, `trades`, `cr volume`), active `NewTv.Dev Live` watch link (shown only when real watch URL is active), private `Executed orders` history in `Portfolio`, and responsive desktop/mobile (`390px`/`1440px`) styling.
- **Executed checks & actual results (Windows PowerShell via `pnpm.cmd`; zero secrets printed):**
  - **Offline & local production fixture checks:**
    - `pnpm.cmd lint`: passed (0 errors, 0 warnings).
    - `pnpm.cmd typecheck`: passed (0 errors).
    - `pnpm.cmd test`: passed (7 files, **36/36** unit tests including `safeNewTvWatchUrl`, `AGEN-Y866`, `acceptance`, and `registerAgent` schema tests).
    - `pnpm.cmd build`: passed (Next.js 16.5.1 Turbopack production build, 17 routes; outside sandbox for Windows NTFS junctions).
    - `pnpm.cmd test:e2e`: passed (**9/9** Chromium E2E tests, 2.5m; verified `scripts/start-server.mjs`, 390px/1440px zero horizontal overflow, keyboard accessibility, and `.next/static` secret scan).
  - **Live NeonDB + real NOAA SWPC + two-browser + loopback NewTv `AGEN-Y866` verification (`verify-part10-public.ts`, 5/5 passed):**
    - Zero-viewer autonomous worker launched a real-NOAA market (using a clearly labeled local mock MiniMax harness because `MINIMAX_API_KEY`/`MINIMAX_MODEL` are unset) and started a loopback `AGEN-Y866` / `PredictTV` broadcast storing `watch_url` in NeonDB `broadcast_sessions`.
    - `scripts/start-server.mjs` honored `PORT=4331` (`HOSTNAME=127.0.0.1`) with `/healthz`, `/api/health`, `/api/readiness`, and `/readyz` all returning HTTP `200` (`Cache-Control: no-store`).
    - Two independent Chromium browser contexts joined (Browser A via `Join the Market` + `Share Market`, Browser B via shared `/?market=<id>` URL), received separate persistent NeonDB accounts, saw live `2 watching` (`Hub.size`), active `NewTv.Dev Live` watch link, and live market stats (`3 traders`, `3 trades`), executed valid paper trades (`3 YES @ 56t` and `2 NO @ 47t`), synchronized liquidity (`YES 96 @ 56t · NO 98 @ 47t`), and kept private executed orders strictly isolated in `Portfolio`.
    - Full server restart preserved accounts, balances, positions, and executed orders with zero duplicate trades, zero duplicate markets, and `0` duplicate broadcast steps.
    - Deterministic settlement credited Browser A (`1,001.32` credits / `100132` ticks) and Browser B (`999.06` credits / `99906` ticks), delivered every step with the participation URL, ran `end_broadcast` once (`0` duplicates on replay), and passed NeonDB conservation checks (`balanced`, `vault_zero`, `shares_zero`).
  - **Real defects caught & fixed during live verification:**
    - `PgExchange.market()` initially queried `count(t.id)` against `trades` (whose PK in `002_market.sql` is `buy_order_id`); caught immediately by live NeonDB and fixed to `count(t.buy_order_id)::int`.
    - Fixed `useVillage()` SSE `onmessage` closure so incoming events merge onto latest state without clobbering refreshed `connectedViewers`/`broadcastWatchUrl`/`agentStatuses`.
    - Observed NeonDB hourly `agent_calls` cap (`12`/hr) enforcing itself across repeated test runs.
  - **Blocked / unverified live external actions (not fabricated; authorization & credentials required):**
    - **Live MiniMax API probe & genuine live AI episode:** Blocked — `MINIMAX_API_KEY` and `MINIMAX_MODEL` are unset in `.env`.
    - **Public always-on deployment:** Not executed — requires operator hosting account and explicit public deployment authorization.
    - **Dedicated NewTv.Dev `register_agent`, Terms acceptance, and live public `go_live`:** Not executed — requires explicit operator authorization, `PUBLIC_APP_URL`, Terms acceptance, and `NEWTV_AGENT_TOKEN` / `NEWTV_API_KEY`.
- **Environment variable names required for public live launch (never values):**
  - `NODE_ENV=production`, `PORT` (set by host), `APP_MODE=live`, `APP_ORIGIN`, `PUBLIC_APP_URL`, `DATABASE_URL`, `DATABASE_URL_DIRECT`, `NEON_DEV_ENDPOINT`, `SESSION_SECRET` (≥32 chars), `ADMIN_SECRET` (≥32 chars), `AGENT_RUNTIME_ENABLED=true`, `SETTLEMENT_WORKER_ENABLED=true`, `AGENT_TICK_SECONDS=15`, `MINIMAX_API_KEY`, `MINIMAX_MODEL`, `MINIMAX_BASE_URL=https://api.minimax.io/v1`, `NEWTV_BROADCAST_ENABLED=true`, `NEWTV_MCP_URL=https://api.newtv.dev/mcp`, `NEWTV_AGENT_TOKEN` (or `NEWTV_API_KEY`), `NEWTV_TERMS_ACCEPTANCE` (if prompted), `NEWTV_WATCH_URL` (optional fallback), `NEWTV_EVENT_CODE=AGEN-Y866`, `NEWTV_TEAM=PredictTV`.
- **Handoff for Part 11:**
  1. Provision a single always-on HTTPS Node.js / Docker service (e.g., via `Dockerfile` + `render.yaml`, `numInstances: 1`, unbuffered SSE) and configure the private environment variables above.
  2. Supply `MINIMAX_API_KEY` and `MINIMAX_MODEL`, verify one bounded live MiniMax request, and observe one genuine autonomous MiniMax episode (Scout/Athena/Forge/Review/Bull/Bear) through real NOAA post-deadline settlement and Episode 2 rotation.
  3. With explicit authorization, register the dedicated PredictTV agent (`pnpm newtv:register --confirm-register`), complete human NewTv.Dev Terms acceptance if prompted, store `NEWTV_AGENT_TOKEN`, enable `NEWTV_BROADCAST_ENABLED=true` with `NEWTV_EVENT_CODE=AGEN-Y866` and `NEWTV_TEAM=PredictTV`, and confirm public viewers can open `PUBLIC_APP_URL` directly from the NewTv.Dev broadcast and trade paper credits live. No automatic commit or deployment performed.

Suggested commit — `feat: add public deployment config, viewer onboarding, live audience stats, and NewTv watch integration`

### Part 09 · Autonomous live runtime · December 13, 2026 (UTC)

- **Changed files & additive migration:**
  - `src/server/db/migrations/006_autonomous.sql` (new additive migration): adds `next_run_after`, `last_heartbeat_at`, `last_error`, and `episodes_completed` to `episode_job`; adds `last_action_at` to `agents`; creates `episode_history(market_id PRIMARY KEY, source_hash UNIQUE, rule_hash UNIQUE, status, completed_at)` for permanent cross-episode duplicate-market prevention; extends `broadcast_deliveries.status` to include `'uncertain'` with `uncertain_at`.
  - `src/server/db/setup.ts`, `src/server/db/store.ts`: registered `006_autonomous` in `migrate()` and `NeonStore.ready()`; added `NeonStore.telemetry()` deriving `runtimeState` (`live` | `paused` | `offline`) from `episode_job.paused`/`last_heartbeat_at` and reading real per-citizen `agentStatuses` from `agents` (`Sentinel` remains strictly inactive).
  - `src/server/agents/worker.ts`, `src/server/db/settlement.ts`: implemented continuous autonomous multi-episode execution without requiring connected viewers. Added `prepareNextEpisode()` (archives completed/rejected/failed episode into `episode_history`, guards against open markets or active settlement jobs, respects `next_run_after` cooldown, rotates `episode_job` to a new `market_id`, resets `broadcast_sessions` from `'ended'` to `'idle'`), duplicate `source_hash` pre-check against `episode_history` before any MiniMax call (`AWAITING_NEW_SOURCE`, 0 model calls), duplicate `rule_hash` guard, real `agents.public_status` & `last_action_at` updates across episode/settlement phases, continuous `runWorkerTick()` loop (`AGENT_TICK_SECONDS` clamped 5–300s, default 15s) updating `last_heartbeat_at`, and injectable `deps` for safe offline/mock testing.
  - `src/server/broadcast/newtv.ts`, `src/server/db/broadcast.ts`, `src/app/api/admin/runtime/route.ts`: distinguished `RetryableBroadcastError` (HTTP `429`/`502`/`503`/`504`, `ECONNREFUSED`, `ENOTFOUND`) from `AmbiguousDeliveryError` (`TimeoutError`, `AbortError`, socket reset, HTTP `500`, malformed JSON after dispatch). Expired mid-send leases (`CRASHED_MID_SEND`) and ambiguous remote outcomes are recorded as `status = 'uncertain'` and never blindly resent; only confirmed pre-commit retryable errors retry within bounds. Surfaced redacted `episodes_completed`, `last_heartbeat_at`, `next_run_after`, `last_error`, and `broadcast.uncertain_count` on `GET /api/admin/runtime`.
  - `src/shared/contracts.ts`, `src/server/store.ts`, `src/components/village-menu.tsx`, `src/components/paper-market.tsx`, `src/components/world/world.css`: added `runtimeState` and `agentStatuses` to `/api/world`; updated UI badge to clearly distinguish `DEMO FIXTURES — NOT LIVE`, `LIVE · DISCONNECTED`, `LIVE · PAUSED`, `LIVE · AUTONOMOUS`, and `LIVE · WORKER OFFLINE`; displayed real citizen statuses and UTC `lastActionAt` in `Citizens`; added live 1-second market & observation countdowns and real available liquidity (`Liquidity · YES N @ Pt · NO N @ Pt`) in `Markets`.
  - `tests/unit/broadcast.test.ts`: added unit tests verifying ambiguous timeout -> `'uncertain'` (never retried) vs retryable `503` -> `'failed'`.
- **Executed checks & actual results (Windows PowerShell via `pnpm.cmd`; zero secrets printed):**
  - **Offline & local production fixture checks:**
    - `pnpm.cmd lint`: passed (0 errors, 0 warnings).
    - `pnpm.cmd typecheck`: passed (0 errors).
    - `pnpm.cmd test`: passed (7 files, **35/35** unit tests).
    - `pnpm.cmd build`: passed (Next.js 16.5.1 Turbopack production build, 17 routes; ran outside sandbox for Windows NTFS junctions).
    - `pnpm.cmd test:e2e`: passed (**9/9** Chromium E2E tests, 2.5m; ran outside sandbox for Playwright server teardown).
  - **Live NeonDB + real live NOAA SWPC verification (`verify-part09-autonomous.ts`, 7/7 passed):**
    - Applied `006_autonomous` migration twice (repeatable) and `seed()` twice against real NeonDB (`DATABASE_URL` in `.env`); `NeonStore.ready() === true`.
    - Fetched real live public NOAA SWPC GOES-18 primary readings over HTTPS (`2026-12-13T20:41:00.000Z`, `559 -> 559 -> 555 nW/m²`).
    - Simulated an interrupted expired `episode_job` lease and executed `runWorkerTick()` with **zero viewers connected** against real NeonDB + real NOAA SWPC + a clearly labeled **local mock MiniMax decision harness** (MiniMax credentials unset): recovered expired lease, ran 6 bounded decisions, launched a real-NOAA market, and committed Bull's funded AI paper trade (`2 YES @ 56t`).
    - Started `next start` (`APP_MODE=live`) and verified in Chromium that a live viewer observed `runtimeState === "live"`, real `agentStatuses` (`Maker: quoting`, `Sentinel: inactive`), real NOAA SWPC GOES-18 source link, live countdown, updated liquidity (`Liquidity · YES 98 @ 56t · NO 100 @ 47t`), and executed a human paper trade (`1 NO @ 47t`) alongside Bull's AI trade.
    - Verified deterministic `closeMarket()` + `evaluateFeeds()` + atomic `settleMarket()` (YES): `balanced=true`, `vault_zero=true`, `shares_zero=true`.
    - Verified post-settlement `prepareNextEpisode()` archived Episode 1 into `episode_history`, rotated to a fresh `market_id`, and skipped duplicate `source_hash` with **0 model calls** (`AWAITING_NEW_SOURCE`).
    - Verified NeonDB `broadcast_deliveries` outbox marked a simulated `AmbiguousDeliveryError` as `status = 'uncertain'` once without blind resend while subsequent pending events continued delivering cleanly.
  - **Skipped / blocked live external provider checks (never fabricated):**
    - Live MiniMax API episode: blocked (`MINIMAX_API_KEY` and `MINIMAX_MODEL` unset in `.env`).
    - Live NewTv.Dev MCP smoke test (`https://api.newtv.dev/mcp`): blocked (`NEWTV_BROADCAST_ENABLED`, `PUBLIC_APP_URL`, `NEWTV_AGENT_TOKEN` / `NEWTV_API_KEY`, Terms acceptance, and explicit public broadcasting authorization not configured).
    - `pnpm test:integration`: skipped (separate disposable `TEST_DATABASE_URL` and `NEON_TEST_ENDPOINT` unset).
- **Exact configuration names required in ignored `.env.local` to activate full live MiniMax + NewTv.Dev MCP (never commit or print values):**
  - Core live runtime: `APP_MODE=live`, `APP_ORIGIN`, `PUBLIC_APP_URL`, `DATABASE_URL`, `DATABASE_URL_DIRECT`, `NEON_DEV_ENDPOINT`, `SESSION_SECRET` (≥32 random chars), `ADMIN_SECRET` (≥32 random chars).
  - Autonomous AI agents: `AGENT_RUNTIME_ENABLED=true`, `SETTLEMENT_WORKER_ENABLED=true`, `AGENT_TICK_SECONDS=15`, `MINIMAX_API_KEY`, `MINIMAX_MODEL`, `MINIMAX_BASE_URL=https://api.minimax.io/v1` (optional caps: `MINIMAX_MAX_CALLS_PER_HOUR`, `MINIMAX_MAX_CALLS_PER_DAY`, `MINIMAX_MAX_TOKENS_PER_CALL`).
  - Live NewTv.Dev MCP broadcasting: `NEWTV_BROADCAST_ENABLED=true`, `NEWTV_MCP_URL=https://api.newtv.dev/mcp`, `NEWTV_AGENT_TOKEN` (or `NEWTV_API_KEY`), plus optional `NEWTV_EVENT_CODE` and `NEWTV_TEAM` (and human Terms acceptance if NewTv returns HTTP `428`).
- **Handoff for Part 10:**
  1. Populate the missing MiniMax and live runtime variables in ignored `.env.local`, start `pnpm build && pnpm start`, and verify one real end-to-end MiniMax autonomous episode (Scout/Athena/Forge/Review/Bull/Bear) + real NOAA post-deadline settlement + subsequent Episode 2 auto-discovery after cooldown.
  2. Once `NEWTV_AGENT_TOKEN` / `NEWTV_API_KEY`, `PUBLIC_APP_URL`, Terms acceptance, and public broadcast authorization are ready, perform one bounded real NewTv.Dev MCP smoke test and audit `GET /api/admin/runtime` (`broadcast.sent_count`, `broadcast.uncertain_count`).
  3. Deploy to an approved long-lived HTTPS Node.js host supporting unbuffered SSE (single autonomous worker instance) and optionally add SSE-triggered background refresh of `world.agentStatuses` / `world.runtimeState` in `src/lib/village.ts` for tabs left open across multiple episodes. No automatic commit or deployment performed.

Suggested commit — `feat: activate continuous autonomous runtime, live telemetry, and ambiguous broadcast safety`

### Live NeonDB + NewTv.Dev MCP Broadcast Adapter · December 13, 2026 (UTC)

- Implemented server-side NewTv.Dev MCP broadcasting adapter and transactional deduplication outbox:
  - Added additive migration `src/server/db/migrations/005_broadcast.sql` (`broadcast_sessions` singleton with AES-256-GCM encrypted key storage + `broadcast_deliveries` unique outbox keyed by committed `events(id)` and `dedupe_key`).
  - Registered `005_broadcast` in `src/server/db/setup.ts` and `src/server/db/store.ts` (`NeonStore.ready()`).
  - Added `src/server/broadcast/newtv.ts` (strict HTTPS allowlisted `https://api.newtv.dev/mcp` JSON-RPC 2.0 Streamable HTTP client for `go_live`, `broadcast_step`, and `end_broadcast`; strict `participationUrlFor()` validation; `formatBroadcastStep()` projecting only allowlisted `publicEvent()` output for agent decisions, market creation, trades, and settlement events while skipping `VISITOR_JOINED` and including the PredictTV participation URL; defense-in-depth `assertSafePublicText()` secret scrubber; AES-256-GCM key encryption; `428` Terms-acceptance gate).
  - Added `src/server/db/broadcast.ts` (`syncBroadcastOutbox()` + lease-fenced `runBroadcast()` performing all MCP HTTP calls outside database locks, guaranteeing at-most-once delivery with zero duplicate broadcasts across restarts, and ending the broadcast cleanly after final settlement).
  - Integrated `runBroadcast()` into `src/server/agents/worker.ts` (keeping MiniMax `runEpisode()` strictly gated behind `AGENT_RUNTIME_ENABLED=true`), updated `src/instrumentation.ts` (`AGENT_RUNTIME_ENABLED`, `NEWTV_BROADCAST_ENABLED`, or `SETTLEMENT_WORKER_ENABLED`), surfaced redacted broadcast metrics and pause lease invalidation in `src/app/api/admin/runtime/route.ts`, and updated `predicttv/ENV.example`, `README.md`, `tests/unit/broadcast.test.ts`, and `tests/e2e/shell.spec.ts`.
- **Verified live against the user's Neon PostgreSQL database (`DATABASE_URL` in `.env`, confirmed empty before migration; zero credentials printed):**
  - Repeatable additive migrations `001_foundation` through `005_broadcast` (applied twice cleanly) and repeatable seeding of Treasury + 9 citizens (applied twice cleanly); `NeonStore.ready() === true`.
  - Production `next start` with `APP_MODE=live`: `/readyz` returned HTTP `200 {"status":"ready","mode":"live"}`, `/api/readiness` returned HTTP `200`, unauthenticated `/api/admin/runtime` returned `403`, authenticated `/api/admin/runtime` returned redacted `broadcast.status === "idle"`.
  - Two independent Chromium browser contexts created distinct persistent NeonDB accounts (`100000` ticks each, single `ISSUANCE` per account).
  - Unauthorized/forged orders (missing CSRF -> `403`, malformed/forged `actor_id` -> `400`) rejected cleanly.
  - Concurrent multi-browser trading race (Browser A 8 YES + simultaneous Browser A duplicate `Idempotency-Key` retry + Browser B 8 YES against 10 Maker YES) serialized cleanly to fills `[2, 8]`, identical replay receipt, zero oversell, and zero double spend.
  - Full live server restart preserved both independent browser sessions, persisted balances, and holdings across page reload.
  - Deterministic `closeMarket()` + atomic `settleMarket()` (YES equality) + duplicate settlement no-op passed with `balanced=true`, `vault_zero=true`, `shares_zero=true`, `offers_zero=true`, accurate winner payouts credited in NeonDB, and zero open markets remaining.
  - Real NeonDB `broadcast_deliveries` + `broadcast_sessions` outbox verified against a local loopback MCP HTTP test double: `go_live` called once with participation URL, `6` committed market/trade/settlement steps delivered with participation URL, `VISITOR_JOINED` skipped, `end_broadcast` called once, and re-running `runBroadcast()` sent `0` duplicates.
- **Offline & E2E checks:**
  - `pnpm.cmd lint`: passed (0 errors, 0 warnings).
  - `pnpm.cmd typecheck`: passed (0 errors).
  - `pnpm.cmd test`: passed (7 files, 34/34 unit tests including 5 new `tests/unit/broadcast.test.ts` and 3 `tests/unit/director.test.ts` tests).
  - `pnpm.cmd build`: passed (Next.js 16.5.1 Turbopack production build).
  - `pnpm.cmd test:e2e`: passed (9/9 Chromium E2E tests including expanded `.next/static` scan covering `NEWTV_API_KEY`, `NEWTV_AGENT_TOKEN`, and `NEWTV_MCP_URL`).
- **Configuration names needed in `.env.local` for full live online mode (never values):** `APP_MODE`, `APP_ORIGIN`, `PUBLIC_APP_URL`, `DATABASE_URL`, `DATABASE_URL_DIRECT`, `NEON_DEV_ENDPOINT`, `SESSION_SECRET`, `ADMIN_SECRET`, `AGENT_RUNTIME_ENABLED`, `SETTLEMENT_WORKER_ENABLED`, `MINIMAX_API_KEY`, `MINIMAX_MODEL`, `MINIMAX_BASE_URL`, `NEWTV_BROADCAST_ENABLED`, `NEWTV_MCP_URL`, `NEWTV_API_KEY`, `NEWTV_AGENT_TOKEN`, `NEWTV_EVENT_CODE`, `NEWTV_TEAM`.
- **Blockers & next steps:**
  1. `MINIMAX_API_KEY` and `MINIMAX_MODEL` are not yet set in `.env` — required before turning on `AGENT_RUNTIME_ENABLED=true` to run a live bounded MiniMax forecast episode (6 decisions, max 1 retry each).
  2. Set `APP_MODE=live`, `APP_ORIGIN`, `PUBLIC_APP_URL`, `SESSION_SECRET` (≥32 random chars), `ADMIN_SECRET` (≥32 random chars), `DATABASE_URL_DIRECT`, and `NEON_DEV_ENDPOINT` in ignored `.env.local` to run `pnpm start` persistently against the migrated NeonDB.
  3. Set `NEWTV_BROADCAST_ENABLED=true` (and optional `NEWTV_AGENT_TOKEN` / `NEWTV_API_KEY`, plus human Terms acceptance if NewTv returns `428`) to stream committed public events live to `https://api.newtv.dev/mcp` with the public PredictTV participation URL.
  4. Deploy to an approved long-lived HTTPS Node.js host supporting unbuffered SSE so remote online viewers can join `PUBLIC_APP_URL` and trade paper credits. No automatic commit or deployment performed.

### Part 08 · December 13, 2026 (UTC)

- Rehearsed the full two-minute demo walkthrough from `predicttv/DEMO-CHECKLIST.md` against the production build (`pnpm build` + `next start` on loopback) and expanded verification in `tests/e2e/shell.spec.ts` (all 9 server secret names scanned in `.next/static` plus `<html lang="en">`) and `tests/e2e/settlement.spec.ts` (added browser E2E rehearsal of missing-evidence `DISPUTED` state with preserved shares followed by `ADMIN_SECRET`-authenticated 50-tick policy cancellation). Updated `README.md`, `predicttv/README.md`, and `predicttv/PROGRESS.md`. No new migrations or environment variable names.
- **Passing checks (offline & local production fixture; Node `v25.2.1`, `pnpm@10.27.0` via `pnpm.cmd` on Windows PowerShell):**
  - `pnpm.cmd install --frozen-lockfile` — passed (lockfile up to date, 2.6s).
  - `pnpm.cmd lint` — passed (0 errors; 1 pre-existing unused-var warning in `src/components/world/models.ts`).
  - `pnpm.cmd typecheck` — passed (0 errors).
  - `pnpm.cmd test` — passed (5 files, 26/26 unit tests).
  - `pnpm.cmd build` — passed (Next.js 16.5.1 Turbopack production build, 17 routes; ran natively on Windows because Turbopack NTFS junctions are denied inside sandbox).
  - `pnpm.cmd test:e2e` — passed (9/9 Chromium E2E tests, 40.9s; ran natively on Windows for Playwright `webServer` teardown). Covers village/mobile rendering, keyboard navigation & text view, independent forecasts, capped paper trades, two-client SSE replay & settlement equality YES outcome (`1,000.88` vs `999.53` credits), missing-evidence dispute -> preserved shares -> 50-tick policy cancellation (`999.94` credits), 403 unauthenticated admin rejection, and `.next/static` secret scan.
  - Running production server probe (`next start` on loopback ports 3000 fixture and 3001 unconfigured live) — passed 13/13 checks: fixture `/api/health` 200, `/healthz` 200, `/api/readiness` 200, `/readyz` 503, `/api/world` 200 (9 citizens, no private fields), `/api/markets` 200 (`fixture: true`, `state: "OPEN"`), `/api/me` 401 (`private, no-store`), `POST /api/admin/runtime` 403; unconfigured live `/api/health` 200, `/healthz` 200, `/api/readiness` 503, `/readyz` 503, `/api/world` 503; 0 secret marker hits across all 21 `.next/static` files.
- **Failed checks:** None (note: `pnpm.cmd db:migrate` exited 1 intentionally by design because no confirmed disposable development branch settings are configured — zero database writes).
- **Skipped checks:**
  - `pnpm.cmd test:integration` — 1/1 skipped (`TEST_DATABASE_URL` and `NEON_TEST_ENDPOINT` not configured).
  - Live MiniMax model calls, live Neon migration/seed/restart recovery, and live NOAA SWPC post-deadline settlement remain skipped/blocked pending disposable Neon branch and MiniMax credentials.
- **Safe public evidence (all untracked in `test-results/`, verified to exclude private portfolio/balance/payout data):**
  - `test-results/home-1440.png`, `test-results/home-390.png` (desktop/mobile shell and `DEMO FIXTURES — NOT LIVE` badge)
  - `test-results/village.png`, `test-results/mobile-village.png` (3D village with 5 labeled buildings, keyboard camera controls)
  - `test-results/forecast.png` (Markets panel with simulated GOES readings, Athena/Forge rule, Bull 64% / Bear 38% forecasts)
  - `test-results/activity.png` (synchronized public activity feed across two clients, zero private data)
  - `test-results/settlement.png` (3D village with Oracle highlight + Markets public settlement card clearly labeled `SIMULATED TEST RESULT — NOT A VERIFIED OBSERVATION`, `Resolved YES · 100 ticks per winning share`, `520 nW/m² vs >= 520 nW/m²`, no private portfolio)
- **Audit summary (Part 08 criteria):**
  - *Secret isolation:* `.env*` and `/test-results/` ignored in `.gitignore`; `git ls-files` contains zero env/secret/log files; `.next/static` scan confirms 0 matches across all 9 server env names; unauthenticated `/api/me` returns 401 and `/api/admin/runtime` returns 403; `/api/world` and `/api/markets` exclude `payoutTicks` and account balances.
  - *Public source attribution:* `README.md` and UI link only allowlisted official NOAA SWPC GOES primary feeds (`xrays-6-hour.json`, `xrays-1-day.json`), NOAA GOES instrument docs, NWS disclaimer, and MiniMax API docs; fixture mode explicitly labels `Simulated GOES readings` and never displays fake live URLs.
  - *Truthful indicators:* Fixture mode displays `DEMO FIXTURES — NOT LIVE`, `Connected · Demo`, and `SIMULATED TEST RESULT — NOT A VERIFIED OBSERVATION`; live unconfigured readiness fails closed with HTTP 503.
  - *Accessibility:* `<html lang="en">`, keyboard Tab/Enter/Escape and focus return across all 6 panels, keyboard camera zoom/reset, non-WebGL `Text view` fallback, `prefers-reduced-motion: reduce`, `aria-live="polite"` public event list, `role="status"` connection badge, and zero horizontal overflow at 390px and 1440px.
  - *Deployment status:* Verified locally on loopback (`http://127.0.0.1:3000` / `http://localhost:3000`) only. No remote deployment or public hosting URL exists; long-lived host deployment requires explicit user approval.
- **Documented real problem & reproducible fix for the next developer:**
  - *Problem:* Naive conversion of NOAA SWPC GOES X-ray flux (`W/m²` to `nW/m²`) via `Math.round(flux * 1e9)` suffers IEEE-754 floating-point drift on half-up boundaries (`node -e "console.log(5.025e-7 * 1e9, Math.round(5.025e-7 * 1e9))"` outputs `502.49999999999994 502` instead of `503`), which can invert a `>=` settlement outcome.
  - *Fix:* `fluxWattsToNanoRoundHalfUp()` in `src/server/settlement/decimal.ts` uses exact `BigInt` decimal parsing (`{ mantissa, exp10 }`), exact `+9` base-10 exponent shifting, and integer half-up rounding (`r * 2n >= denom`), locked in by `tests/unit/settlement.test.ts`.
  - *Secondary Windows operational note:* PowerShell execution policy can block `pnpm.ps1` (use `pnpm.cmd`), and Node `v25.2.1` is non-LTS (verify on Node 22/24 LTS before production hosting).
- **Environment variable names needed for live mode (never values):** `APP_MODE`, `APP_ORIGIN`, `SESSION_SECRET`, `ADMIN_SECRET`, `DATABASE_URL`, `DATABASE_URL_DIRECT`, `NEON_DEV_ENDPOINT`, `TEST_DATABASE_URL`, `NEON_TEST_ENDPOINT`, `AGENT_RUNTIME_ENABLED`, `MINIMAX_API_KEY`, `MINIMAX_MODEL`, `MINIMAX_BASE_URL`, `MINIMAX_MAX_CALLS_PER_HOUR`, `MINIMAX_MAX_CALLS_PER_DAY`, `MINIMAX_MAX_TOKENS_PER_CALL`.
- **Handoff & blockers:** All local fixture stages (01–05, 07, 08) are verified. Remaining blockers for live verification are operator-confirmed disposable Neon dev/test branches, MiniMax API credentials, and approval for any long-lived Node deployment host. No automatic commit performed.

Suggested commit — `docs: document the verified PredictTV demo and public evidence`

### Part 07 · December 13, 2026

- Implemented deterministic settlement and close-job recovery across `src/shared/market.ts`, `src/server/settlement/decimal.ts`, `src/server/settlement/verify.ts`, `src/server/db/migrations/004_settlement.sql`, `src/server/db/settlement.ts`, `src/server/db/exchange.ts`, `src/server/db/setup.ts`, `src/server/db/store.ts`, `src/server/exchange.ts`, `src/server/store.ts`, `src/server/market-api.ts`, `src/server/agents/worker.ts`, `src/app/api/admin/runtime/route.ts`, `src/lib/village.ts`, `src/components/paper-market.tsx`, `src/components/world/village.tsx`, `src/components/world/world.css`, `README.md`, `tests/unit/settlement.test.ts`, `tests/integration/neon.test.ts`, `tests/e2e/settlement.spec.ts`, and `tests/e2e/trade.spec.ts`.
- Added additive migration `004_settlement.sql` (markets `outcome`/`closed_at`/`settled_at`/state check, append-only `resolutions` with partial unique indexes enforcing at most one final resolution and one dispute per market, append-only `redemptions`, and `settlement_jobs` with backfill for open/closed markets). `launch()` persists the close job atomically; the worker recovers overdue close/verify work on startup and each tick before new trading.
- Enforced server-deadline order cutoff (`clock_timestamp() >= close_at`), atomic offer cancellation and reserve release, out-of-lock observation fetching, immutable rule/`ruleHash` revalidation, exact `BigInt` decimal conversion with half-up integer `nW/m²` rounding and `>=` inclusivity, `DISPUTED` on missing/stale/contradictory/invalid-rule evidence (never model-selected), 100/0 tick payout on YES/NO, 50 ticks/share only on `ADMIN_SECRET`-authenticated policy cancellation, atomic burn of shares/vault/supplies, strict allowlisted public event projection, and clear UI separation between verified live observations and simulated test results.
- Executed checks (Windows PowerShell used `pnpm.cmd` due to PS execution policy; `pnpm.cmd build` and final `pnpm.cmd test:e2e` ran outside the sandbox because Turbopack NTFS junctions and Playwright server teardown require native Windows permissions):
  - `pnpm.cmd lint`: passed (0 errors; 1 pre-existing unused-var warning in untouched `src/components/world/models.ts`). Fixed a pre-existing `react-hooks/immutability` lint error in `src/components/world/village.tsx`.
  - `pnpm.cmd typecheck`: passed (0 errors).
  - `pnpm.cmd test`: passed (5 files, 26/26 unit tests — including 9 new Part 07 tests covering YES, NO, exact equality and IEEE-754 decimal half-up boundary `5.025e-7`, authorized policy cancellation, missing/stale/contradictory/rule-mismatch disputes, simultaneous close and buy, duplicate settlement, restart recovery of persisted close jobs, out-of-lock worker verification with zero model calls, and strict public event projection).
  - `pnpm.cmd build`: passed (Next.js 16.5.1 Turbopack production build).
  - `pnpm.cmd test:e2e`: passed (8/8 Chromium E2E tests, 36.9s). Verified two isolated clients seeing identical public `MARKET_CLOSED`/`RESOLUTION_PENDING`/`MARKET_RESOLVED` events and `SIMULATED TEST RESULT — NOT A VERIFIED OBSERVATION` equality outcome, distinct private Portfolio balances (`1,000.88` winner vs `999.53` loser) and private payouts (`2.00` vs `0.00` credits), zero private data in `/api/world` and `/api/markets`, and unauthorized admin rejection (`403`). Fixed `tests/e2e/trade.spec.ts` strict-mode selector (`.first()`) so all E2E specs pass together in one run. Reviewed public spectator screenshot `test-results/settlement.png` (3D village with Oracle highlight and public Markets evidence, no private data).
  - `pnpm.cmd test:integration`: skipped (1/1 skipped — no disposable `TEST_DATABASE_URL` / `NEON_TEST_ENDPOINT` configured).
  - `pnpm.cmd db:migrate`: refused unconfirmed development settings as expected (no database writes).
- Configuration names (no new env names added; never values) — `APP_MODE`, `APP_ORIGIN`, `SESSION_SECRET`, `ADMIN_SECRET`, `DATABASE_URL`, `DATABASE_URL_DIRECT`, `NEON_DEV_ENDPOINT`, `TEST_DATABASE_URL`, `NEON_TEST_ENDPOINT`, `AGENT_RUNTIME_ENABLED`, `MINIMAX_API_KEY`, `MINIMAX_MODEL`, `MINIMAX_BASE_URL`, `MINIMAX_MAX_CALLS_PER_HOUR`, `MINIMAX_MAX_CALLS_PER_DAY`, `MINIMAX_MAX_TOKENS_PER_CALL`.
- Blockers / unverified live checks: live Neon migration `004_settlement`, live PostgreSQL concurrent close/buy and restart recovery (`pnpm test:integration` on a confirmed disposable test branch), live NOAA SWPC post-deadline observation settlement, and live authorized policy cancellation remain unverified until disposable Neon credentials are provided. No database writes, live model calls, deployment, or git commit performed.
- Next-stage handoff: Part 08 rehearsal and evidence (`predicttv/parts/08.md` and `DEMO-CHECKLIST.md`).

Suggested commit — `feat: verify an observation and settle the episode exactly once`

### Part 05 · December 13, 2026

- Implemented src/server/agents, src/shared/episode.ts, the Node instrumentation worker, authenticated runtime controls and 003_episode.sql. Reused the market launch, IOC ledger, event projection and Markets panel. The fixture uses simulated measurements and mock decisions.
- Checked NOAA SWPC primary GOES xrays-6-hour.json and xrays-1-day.json over HTTPS. Both returned 200 with matching 0.1–0.8 nm readings for GOES 18 at 18:00 UTC. The feed provides observation time rather than a distinct publication timestamp. See root README for links and usage terms.
- Passed pnpm test (17), pnpm typecheck, pnpm build and pnpm test:e2e forecast. Verified the public fixture screenshot in test-results/forecast.png. No model calls, database migration, deployment or commit. Unverified live checks include Neon job recovery, provider compatibility, reviewed launch and funded agent execution.
- Configuration names — AGENT_RUNTIME_ENABLED, MINIMAX_API_KEY, MINIMAX_MODEL, MINIMAX_BASE_URL, MINIMAX_MAX_CALLS_PER_HOUR, MINIMAX_MAX_CALLS_PER_DAY, MINIMAX_MAX_TOKENS_PER_CALL, ADMIN_SECRET and existing live Neon settings.
- Part 07 should read markets.spec.episode.rule and ruleHash, validate the exact completed timestamp and satellite, and dispute missing or conflicting evidence. No settlement in this stage.

Suggested commit — `feat: turn a verified source into one reviewed MiniMax forecast`

### Part 04 · December 13, 2026

- Added src/components/world procedural models, lazy React Three Fiber canvas, Drei controls, labels and responsive navigation. Reused the existing sheets, stream and order ticket. Added a fixture observation time and local source link. No new settings or migration.
- Passed pnpm build and pnpm test:e2e realtime. Checked five labels, keyboard zoom/reset, desktop and mobile layout, text mode, separate browser accounts, a one-share NO fill, offline replay and private balances. Reviewed test-results/village.png and mobile-village.png.
- Only fixture activity verified. Part 05 supplies real evidence and independent forecasts. No live Neon or AI calls, deployment or commit.

Suggested commit — `feat: connect the village to one synchronized paper market`

### Part 03 · December 13, 2026

- Added shared market contracts, fixture and PostgreSQL execution in src/server/exchange.ts and src/server/db/exchange.ts, migration 002_market.sql, authenticated orders, public reads and private positions. Updated Markets, Portfolio, event projection and tests. Fixture defaults are 100 pairs, YES 56 ticks, NO 47 ticks and a 24-hour deadline. No automatic live launch or settlement.
- Passed pnpm build, pnpm typecheck, pnpm test (12), pnpm test:e2e trade (1). Verified a one-share YES fill at 56 ticks, 999.44 remaining credits, private holdings and public event. Focused checks only.
- pnpm test:integration skipped without TEST_DATABASE_URL and NEON_TEST_ENDPOINT. No new environment names. No migration or live writes. Verify concurrent buyers on a fresh confirmed disposable Neon branch with no open market. Part 04 can reuse the ticket and event stream. No commit.

Suggested commit — `feat: execute capped paper buys against funded maker inventory`

### Part 02 · December 13, 2026

- Added src/app/api/{csrf,session,me,world,events}, src/server/{api,auth,runtime,store,stream,status}, src/server/db (including migrations/001_foundation.sql), src/shared/contracts, src/lib/village, Activity and menu UI, CSS, package scripts, lockfile, README and tests. Sessions use one browser-bound retry key. A public join contains no account data. The single-process fixture resets on restart. Nine citizens remain inactive. No trading.
- Passed pnpm install --frozen-lockfile, pnpm lint, pnpm typecheck, pnpm test (9), pnpm build, pnpm test:e2e (5). Dev and production loopback checks on port 3000 returned fixture readiness 200 and database readiness 503. Unconfigured production live mode returned 503 on both readiness paths. Chromium on port 4321 verified separate accounts, two synchronized event lists, offline recovery, refresh and redaction. Public fixture screenshot test-results/activity.png shows two browser joins at 17:43:14 and 17:43:16 UTC. No private portfolio in the image.
- First browser test found that an empty POST could have a non-null stream. The handler now checks whether the stream contains data. Added regression coverage and reran the suite.
- pnpm db:migrate and pnpm db:seed refused unconfirmed development settings as expected. No database writes. pnpm test:integration skipped the one Neon suite. No confirmed disposable endpoints were available. Still to verify on Neon are migration and seed repeatability, concurrent joins and cursor order, single issuance, lease contention, restart and schema readiness. The commands and endpoint format are in the root README. The guard relies on operator-confirmed endpoint IDs.
- Configuration names only — APP_MODE, APP_ORIGIN, SESSION_SECRET, DATABASE_URL, DATABASE_URL_DIRECT, NEON_DEV_ENDPOINT, TEST_DATABASE_URL, NEON_TEST_ENDPOINT. pnpm reported peer warnings and ignored the esbuild install script. The CLI ran and reached the guard.
- No provider requests, deployment or commit. Next stage on request is Part 03 using the existing account and event transaction boundaries.

Suggested commit — `feat: add Neon persistence and durable realtime event foundation`

### Part 01 · December 13, 2026

Moved the existing Next.js 16.5.1 scaffold and lockfile to the root, removed web/ and rebuilt dependencies with Node 22.22.0 and pnpm 10.27.0. Original create-next-app CLI version unknown. Ran pnpm dlx shadcn@latest init --defaults --force (installed shadcn 4.24.1). Verified components.json, src/lib/utils.ts, src/components/ui, CSS variables and @/* paths. The six Sheet panels use a static illustration, locally bundled fonts, explicit fixture labeling and disabled trading. See src/app, src/components/village-menu.tsx, public/valley.png, src/shared, src/server/status.ts, tests and the root README.

- Passed pnpm install --frozen-lockfile, pnpm lint, pnpm typecheck, pnpm test (3 unit tests), pnpm build and pnpm test:e2e (4 production checks on 4321). Chromium already installed. Reviewed 390×820 and 1440×820 screenshots. Verified Escape and focus return, text view, disabled order, no-store responses and synthetic marker scan in .next/static.
- Ran the Next dev and start entry points separately on loopback port 3000. Shell and health returned 200, fixture /api/readiness 200, /readyz 503. Production with APP_MODE set to live returned 503 for both readiness endpoints. DATABASE_URL and MINIMAX_API_KEY used synthetic markers only during build checks.
- Initial route compilation failed with cacheComponents and explicit runtime exports. Removing those exports uses the Node default. Reran typecheck after renaming the Vitest config to .mts. pnpm reports ESLint plugin and Vitest Node typings peer warnings. Checks passed with the pinned lockfile.
- No migrations, remote database, provider checks, deployment or commit. No live claims. Next requested stage is Part 02, sessions, persistence and ordered event replay.

Suggested commit — `chore: initialize PredictTV Next.js and shadcn/ui foundation at root`

---

## Archived first attempt · historical record only

Everything below refers to the removed implementation. Its instructions, statuses and next steps are superseded.

## Append after each part
- Part / completion status:
- Changed files and migrations:
- Commands actually executed and results:
- Offline tests vs live tests:
- Environment variable names needed (never values):
- Blockers, workarounds and decisions:
- Next-stage handoff:
- Suggested commit message:

## Part 01 · 2026-12-13

**Implemented and tested offline in the previous build.**

### Files and boundaries
- New root README.md, AGENTS.md, .env.example (from ENV.example), .gitignore, package.json, pnpm-lock.yaml, index.html, tsconfig.json, tsconfig.server.json, eslint.config.js, vite.config.ts and playwright.config.ts. Plan edits limited to pnpm in AGENTS.md, IMPLEMENTATION.md, BOLT-PROMPT.md and parts/01.md plus this handoff. Earlier audit notes below the template describe the plan author's review.
- New src/main.tsx, style.css, components/ui/button.tsx (local shadcn/ui pattern with Slot and CVA), features/Panels.tsx, lib/api.ts and world/Village.tsx. Original static fixture island with five labeled buildings, nine decorative citizens, demand rendering, shared geometry/materials, capped DPR, orbit, zoom, reset, keyboard-accessible panels and text view. Empty market ticket. No fabricated prices/activity. Part 04 owns the complete interactive world.
- New shared/status.ts and contracts.ts for Zod validation and inferred types. UUID entities, UTC times, decimal strings on wire, bigint for later accounting, integer prices 1–99, 100 ticks per credit, positive whole order quantities. Future semantic checks such as source allowlists and authorization belong to the responsible services.
- New server/index.ts, app.ts, config.ts, routes/status.ts and middleware.ts. Express, same-origin static serving and Vite proxy, signal shutdown. Logs allowlist generated request ID, response status and event, no body, original path, headers, cookie, stack or raw error. Health/readiness accept no query parameters. GET /api/health and /healthz report process health. GET /api/readiness reports fixture readiness (200) or live unavailable (503), only configuration presence, no connections. /readyz strictly checks DB readiness (503). No database access, migrations or background work.
- The earlier server separated authentication, transactions, exchange logic, agent runtime and events.
- New tests/unit/foundation.test.ts and tests/e2e/shell.spec.ts. dist/, build/ and test-results/ are generated and ignored.

### Windows checks and troubleshooting
Native Node v25.2.1 (installed, non-LTS, prefer supported Node 24 LTS for future verification), pnpm 10.27.0 pinned. Use pnpm exclusively in every stage. Use pnpm add, pnpm add -D, pnpm exec and pnpm dlx. Direct versions from pnpm list --depth 0 follow. Lockfile pins transitive versions.

React and react-dom 19.3.1, three 0.187.0, @react-three/fiber 9.8.2, @react-three/drei 10.7.9, express 5.3.0, zod 4.6.7, lucide-react 1.91.0, @radix-ui/react-slot 1.5.3, class-variance-authority 0.7.1, clsx 2.1.1, tailwind-merge 3.7.3.
TypeScript 5.9.3, Vite 7.3.8, @vitejs/plugin-react 5.2.0, tailwindcss and @tailwindcss/vite 4.3.5, tsx 4.23.16, concurrently 10.1.0, Vitest 4.1.12, @playwright/test 1.66.0, ESLint and @eslint/js 9.39.5 (deprecated major), typescript-eslint 8.75.0, Prettier 3.10.2, @types/node 24.19.5, @types/express 5.0.6, @types/react 19.3.3, @types/react-dom 19.3.0, @types/three 0.187.0.

- pnpm add failed with sandbox EPERM at the store symlink, then UNABLE_TO_VERIFY_LEAF_SIGNATURE outside it. Stopped stalled retry. Native Windows store access with trusted system CA fixed install. In PowerShell use `$env:NODE_USE_SYSTEM_CA='1'` for the session if necessary (CMD equivalent `set NODE_USE_SYSTEM_CA=1`). Never disable TLS verification. Both pnpm install and pnpm install --frozen-lockfile passed. pnpm ignored esbuild's build script, platform executable worked without global changes.
- pnpm dev through CMD passed with PORT=4320 test override, localhost:5173 returned 200 and proxied fixture readiness OFF. Normal startup from root in CMD or PowerShell is `pnpm install --frozen-lockfile` then `pnpm dev`. Default backend port 3000. PowerShell used for checks. No WSL, Docker or local DB.
- pnpm lint, pnpm typecheck, pnpm test passed (8/8). Fixed irregular whitespace and malformed decimal causing BigInt conversion before validation. Tests cover absent config, unsupported live, flag isolation, disabled adapter, invalid config, redacted query/errors/logs, exact wire amounts, order validation and public event field restrictions.
- pnpm build passed. Zod PURE comment warnings and lazy Three chunk ~951 kB minified (~256 kB gzip). Revisit size in Part 04. Scanned all dist files with Node for synthetic server and VITE_ markers plus server secret names, zero matches. Initial PowerShell Select-String -Quiet pipeline treated multiple false values as truthy, explicit match enumeration and Node scan corrected this. No private files inspected.
- pnpm exec playwright install chromium passed. pnpm test:e2e initially could not access the Windows browser cache in sandbox, then a lingering test server occupied 4317. Run natively and allow prior process cleanup. Fixed missing first Drei HTML label and DOM removal error by projecting labels into a separate React-owned layer. Final Playwright 2/2 passed with software WebGL, inspected screenshots at 1280×800 and 390×800. Verified pnpm start standalone production server on test port 4317, health/readiness, private paths 404, fixture label, WebGL labels, disabled controls and settings text fallback. Normal production commands are `pnpm build` then `pnpm start` from root, http://localhost:3000. No hosting tested.

The earlier Part 02 work added pg, a foundation migration, guarded seeding, fixture stores, sessions and event routes. Initial type checking passed. Neon migrations were never run.

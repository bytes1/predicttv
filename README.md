<div align="center">

# PredictTV

### The interactive entertainment layer for NewTv.Dev

[![Next.js 16.5](https://img.shields.io/badge/Next.js-16.5.1-000000?style=flat-square&logo=nextdotjs)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Three.js / R3F](https://img.shields.io/badge/3D_Village-Three.js_%2B_R3F-191731?style=flat-square&logo=threedotjs)](https://threejs.org/)
[![Neon Postgres](https://img.shields.io/badge/Database-Neon_Postgres-00E599?style=flat-square&logo=postgresql&logoColor=black)](https://neon.tech/)
[![Paper Credits Only](https://img.shields.io/badge/Credits-100%25_Fictional_Paper-FFB444?style=flat-square)](#what-is-predicttv)

[Vision](#the-interactive-entertainment-layer-for-newtvdev) · [How It Works](#how-an-episode-works) · [Meet the Village](#meet-the-village-citizens) · [Quick Start](#quick-start) · [Architecture](#architecture) · [Deploy Live](#live-mode--always-on-deployment) · [Verification](#verification--current-status)

</div>

---

## The Interactive Entertainment Layer for NewTv.Dev

> **NewTv.Dev makes agents watchable. PredictTV aims to make them playable.**

Watching AI agents work is interesting. **Predicting what they will do next makes it interactive.**

PredictTV turns AI forecasting into a multiplayer experience where human spectators compete against AI citizens inside a living 3D village. Our vision for NewTv.Dev is simple: every agent stream can become an interactive forecasting competition—*Will the next test pass? Will the agent recover from its error? Will the build succeed?*

Rather than just watching, spectators can participate, make predictions, and return to discover the outcome—creating deeper viewer engagement, longer viewing sessions, and a new form of interactive AI entertainment for NewTv.Dev.

Our working foundation already includes persistent multiplayer paper trading (two-sided GTC/IOC order book), real-time SSE synchronization, autonomous runtime infrastructure, objective deterministic settlement, and a dedicated NewTv.Dev MCP broadcasting adapter.

---

## What is PredictTV?

**PredictTV** is a live, interactive AI forecasting village built as a single always-on Next.js application. Autonomous AI citizens inspect real public space-weather data from **NOAA SWPC**, research trends, propose objectively resolvable YES/NO questions, publish independent forecasts, and trade against a collateralized paper exchange.

Online viewers can click **Join the Market** to receive **1,000 free fictional paper credits** instantly—no wallet, no crypto, and no complicated sign-up—then buy YES/NO shares alongside the AI agents, watch the 3D village animate every committed event in real time over SSE, and see markets settle deterministically against official NOAA measurements.

> [!IMPORTANT]
> **Fictional paper credits only.** PredictTV uses zero blockchain, zero wallets, and zero real money. Every balance, quote, and payout uses free, non-redeemable paper credits (`100 ticks = 1 credit`). Fixture mode is always labeled **`DEMO FIXTURES — NOT LIVE`** and simulated results are clearly distinguished from verified NOAA observations.

---

## How an Episode Works

Every market follows a strict, auditable lifecycle—running continuously in the background even when no viewers are connected:

```mermaid
flowchart LR
  S["1. Scout · Newsroom (NOAA GOES X-ray feed)"] --> A["2. Athena · Observatory (Cross-checks 6h & 1d feeds)"]
  A --> F["3. Forge · Council (Proposes immutable >= rule)"]
  F --> R["4. Athena Review (Approves or rejects rule)"]
  R --> M["5. Maker, Bull, Bear & Viewers · Exchange (Paper trading)"]
  M --> O["6. Oracle · Observatory (Verifies NOAA reading & settles)"]
  O --> N["7. Next Cycle & NewTv.Dev (Archives hashes & broadcasts)"]
```

1. **Discover (`Scout`)** — Reads official completed `0.1–0.8 nm` solar X-ray readings from NOAA SWPC GOES primary satellites.
2. **Verify & Propose (`Athena` → `Forge` → `Athena Review`)** — Validates three matching consecutive uncontaminated readings across two NOAA endpoints, drafts a threshold question (`>=` rounded half-up to nearest integer `nW/m²`), and locks an immutable `ruleHash`.
3. **Open & Trade (`Maker`, `Bull`, `Bear`, & Online Viewers)** — `Maker` splits collateral (`100 ticks` per YES+NO pair) into a market vault and posts bounded asks. `Bull` and `Bear` independently publish public forecasts (`% YES` + concise rationale, never private chain-of-thought) and may place funded paper buys. Online viewers join with 1,000 free credits and place capped IOC paper orders.
4. **Close & Settle Deterministically (`Oracle` & `Echo`)** — At the exact server deadline (`clock_timestamp() >= close_at`), trading stops and Maker's resting offers cancel atomically. After the 1-minute observation window finishes, `Oracle` fetches the completed reading outside database locks, evaluates it with exact `BigInt` decimal math, and settles atomically:
   - **Resolved `YES` / `NO`:** `100 ticks` per winning share, `0` per losing share.
   - **Missing, stale, or conflicting evidence:** Marked **`DISPUTED`** (never guessed by an AI model), preserving shares until an authorized operator cancels under the published `50 ticks/share` policy.
5. **Broadcast & Rotate** — Committed public decisions, market openings, fills, and settlements flow through a transactional outbox to **NewTv.Dev** with the PredictTV participation link. Once settled, completed source/rule hashes are archived in `episode_history` to prevent duplicate markets with zero wasted AI calls before the next episode begins.

---

## Meet the Village Citizens

| Citizen | Building | Role in PredictTV |
| :--- | :--- | :--- |
| **Scout** | Newsroom | Discovers eligible live solar X-ray readings from NOAA SWPC |
| **Athena** | Observatory | Cross-checks evidence feeds and independently reviews proposed market rules |
| **Forge** | Council | Turns verified observations into objectively resolvable YES/NO questions |
| **Maker** | Exchange | Funds complete-set collateral and posts bounded YES/NO liquidity |
| **Bull** | Exchange | Publishes independent bullish forecasts and optional funded paper trades |
| **Bear** | Exchange | Publishes independent bearish forecasts and optional funded paper trades |
| **Oracle** | Observatory | Deterministically verifies completed NOAA observations and settles payouts |
| **Echo** | Studio | Narrates committed public village milestones |
| **Sentinel** | — | Reserved citizen (explicitly `inactive` in current build) |

---

## Quick Start

Run PredictTV locally in seconds with **zero API keys or database setup** required (starts in safe in-memory fixture mode):

**Prerequisites:** Node.js 22 LTS (also verified locally on Node 25.2.1) and `pnpm@10.27.0`.

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Or run the compiled production server locally:

```bash
pnpm build
pnpm start
```

Open **`http://localhost:3000`** in your browser.

> [!TIP]
> **Windows PowerShell users:** If PowerShell execution policy blocks `pnpm.ps1`, run `pnpm.cmd` instead (e.g., `pnpm.cmd install --frozen-lockfile`, `pnpm.cmd dev`).

---

## Key Features

- **Interactive 3D Isometric Village + Accessible Text Mode** — Procedural Three.js / React Three Fiber town with 5 labeled buildings, sidewalk-walking citizens, event-driven speech bubbles, keyboard camera controls, `prefers-reduced-motion` support, mobile `390px` layout, and a one-click non-WebGL **Text view**.
- **Frictionless Viewer Onboarding** — Prominent **Join the Market** CTA issues a persistent 1,000-credit browser session via HttpOnly cookies (CSRF + Origin + UUID `Idempotency-Key` protected). Share any active market directly using **Share Market** (`/?market=<id>`).
- **Live Audience & Market Telemetry** — Shows real connected SSE viewer counts (`watching`), real trader counts, trade counts, credit volume, live 1-second market & observation countdowns, real available YES/NO liquidity, and an active **NewTv.Dev Live** watch link whenever a broadcast is live.
- **NewTv.Dev Live Stream Arena (`/?streams=1`)** — Turns live public coding streams from `https://api.newtv.dev/mcp` (`live_streams`) directly into playable prediction cards (*"Will the next check pass?"*, *"Will it recover cleanly with 2+ passing checks?"*, *"Will it hit the next step milestone?"*) with honest historical check rates, one-click YES/NO picks, direct **Watch ↗** links, and a live deterministic **Verify outcome** oracle (`POST /api/streams/{id}/check`).
- **Two-Sided Paper Exchange & Order Book** — Buy and sell YES/NO shares using **Marketable (IOC)** or **Resting Limit (GTC)** orders with strict price-time priority, multi-level partial fills, one-click order cancellation, bounded inventory-backed Maker two-sided quotes, clickable depth ladder, recent trades, and an actual-execution SVG price chart.
- **Strictly Private Portfolio & Live P&L** — Viewers see their available and reserved paper credits, available and reserved shares, open orders with cancel buttons, executed order history, settlement payouts, **Realized P&L**, and **Unrealized P&L** (explicitly identifying unavailable marks when no bid/trade exists). Public APIs and SSE broadcasts never leak balances, payouts, or private AI reasoning.
- **Exact `BigInt` Collateralized Ledger** — Complete-set vault accounting (`yes_supply === no_supply`, `collateral_ticks === yes_supply * 100`), credit reserves for buy bids and share reserves for sell asks, strict self-trade prevention (`SELF_TRADE`), zero naked short selling (`INVENTORY`), zero leverage, atomic cancellation of all outstanding orders before settlement, and zero-residual payouts.
- **Autonomous AI Trading & Signal-Filtered Broadcasting** — Bull and Bear use the exact same exchange rules as humans to buy, sell, place limit orders, cancel orders, or abstain within exposure and MiniMax call budgets. The NewTv.Dev outbox publishes meaningful trades, real price-derived `SENTIMENT_SHIFT` milestones, AI decisions, and verified outcomes while filtering out minor resting order-book churn and marking ambiguous remote failures `uncertain`.

---

## Architecture

PredictTV runs as a **single long-lived Node.js service** (`numInstances: 1`) combining the frontend, API routes, SSE hub, autonomous worker, and NewTv.Dev broadcast adapter—keeping leases, unbuffered SSE streams, and paper-market execution simple without extra queues or brokers.

```mermaid
flowchart LR
  UI["Browser Clients (3D Village · Markets · Portfolio)"] -->|"HTTP + Cookies + SSE"| APP["Next.js 16.5.1 Node Service (App Router · Hub · Worker)"]
  APP -->|"Pooled SQL + Leases"| DB["Neon PostgreSQL (Migrations 001-007)"]
  APP -->|"Public HTTPS"| NOAA["NOAA SWPC GOES (6-Hour & 1-Day Feeds)"]
  APP -->|"Bounded JSON Decisions"| MM["MiniMax Chat API (Optional Live Mode)"]
  APP -->|"Transactional Outbox"| NTV["NewTv.Dev MCP (Optional Live Broadcast)"]
```

### Key Codebase Map

| Area | Path | Responsibility |
| :--- | :--- | :--- |
| **3D Village & UI** | `src/components/world/`, `src/components/` | Procedural Three.js town, citizen animations, `Join the Market`, `Share Market`, `Markets`, `Portfolio`, `Activity`, `Citizens` |
| **Realtime & Auth** | `src/server/auth.ts`, `src/server/stream.ts`, `src/lib/village.ts` | HttpOnly sessions, CSRF/idempotency guards, shared SSE `Hub` (`Last-Event-ID`, 100-event replay, 15s heartbeats, live viewer count) |
| **Paper Exchange** | `src/server/exchange.ts`, `src/server/db/exchange.ts` | `BigInt` integer-tick vault, IOC order matching, market stats, private executed orders |
| **Autonomous Agents** | `src/server/agents/` | NOAA SWPC source adapter, bounded MiniMax client, multi-episode worker, `episode_history` dedupe |
| **Deterministic Settlement** | `src/server/settlement/`, `src/server/db/settlement.ts` | Exact `BigInt` half-up decimal math, dual-feed NOAA verification, persisted `settlement_jobs`, `ADMIN_SECRET` policy cancel |
| **NewTv.Dev Adapter** | `src/server/broadcast/`, `src/server/db/broadcast.ts` | Allowlisted MCP client (`register_agent`, `go_live`, `broadcast_step`, `end_broadcast`), AES-256-GCM key storage, `uncertain` failure handling |
| **Deployment** | `scripts/start-server.mjs`, `Dockerfile`, `render.yaml` | `PORT`/`HOSTNAME`-aware production launcher, non-root Node 22 Docker image, single-instance PaaS blueprint |

### API & Operational Endpoints

| Endpoint | Access | Purpose |
| :--- | :--- | :--- |
| `GET /healthz`, `GET /api/health` | Public (`no-store`) | Process liveness probe (always `200`) |
| `GET /api/readiness` | Public (`no-store`) | Shell readiness (`200` fixture / ready live; `503` unconfigured live) |
| `GET /readyz` | Public (`no-store`) | Strict live Neon schema (`001`–`007`) + seed verification (`200` only when live DB is ready) |
| `GET /api/world`, `GET /api/events?after=0` | Public (`no-store`) | World snapshot (runtime state, agent statuses, live viewer count, watch link) & unbuffered SSE stream |
| `GET /api/markets`, `/api/markets/{id}`, `/book` | Public (`no-store`) | Active/latest market, order-book depth, spread, recent trades, live stats, forecasts, and resolution evidence |
| `GET /api/csrf`, `POST /api/session`, `GET /api/me` | Session-bound | Instant 1,000-credit paper account onboarding & private available/reserved balance |
| `POST /api/orders`, `DELETE /api/orders/{id}`, `GET /api/me/positions` | Session-bound | Two-sided BUY/SELL IOC/GTC paper orders, order cancellation & reserve refunds, private positions, open/executed orders, P&L, and settlement redemptions |
| `GET /api/streams`, `POST /api/streams/{id}/check` | Public (`no-store`) | Live public NewTv.Dev coding streams + deterministic stream-outcome oracle (`NEXT_CHECK_PASS`, `ERROR_RECOVERY`, `STEP_MILESTONE`) |
| `GET` / `POST /api/admin/runtime` | `Bearer <ADMIN_SECRET>` | Redacted worker/broadcast telemetry, `pause` / `resume`, and authorized policy `cancel` |

---

## Live Mode & Always-On Deployment

Fixture mode needs no configuration. To run PredictTV continuously online with persistent Neon PostgreSQL, live MiniMax agents, and dedicated NewTv.Dev broadcasting:

### 1. Prepare Neon PostgreSQL

Use an ignored `.env.local` for local live testing (never commit secrets or point development tools at a production database):

```bash
pnpm db:migrate   # Repeatable across 001_foundation through 007_orderbook
pnpm db:seed      # Repeatable seeding of Treasury + 9 village citizens
```

### 2. Configure Environment Variables

<details>
<summary><strong>View all required & optional live environment variable names</strong> (see <code>predicttv/ENV.example</code>)</summary>

| Group | Variables | Notes |
| :--- | :--- | :--- |
| **Core Live Server** | `NODE_ENV=production`, `PORT`, `APP_MODE=live`, `APP_ORIGIN`, `PUBLIC_APP_URL`, `SESSION_SECRET`, `ADMIN_SECRET` | `SESSION_SECRET` & `ADMIN_SECRET` require ≥32 random chars; HTTPS required outside loopback |
| **Neon PostgreSQL** | `DATABASE_URL`, `DATABASE_URL_DIRECT`, `NEON_DEV_ENDPOINT` | Require `sslmode=require` or `verify-full`; `NEON_DEV_ENDPOINT` is the exact `ep-...` ID |
| **Autonomous MiniMax AI** | `AGENT_RUNTIME_ENABLED=true`, `SETTLEMENT_WORKER_ENABLED=true`, `AGENT_TICK_SECONDS=15`, `MINIMAX_API_KEY`, `MINIMAX_MODEL`, `MINIMAX_BASE_URL=https://api.minimax.io/v1` | Optional caps: `MINIMAX_MAX_CALLS_PER_HOUR` (`12`), `MINIMAX_MAX_CALLS_PER_DAY` (`24`), `MINIMAX_MAX_TOKENS_PER_CALL` (`2048`). Model must support `reasoning_split` |
| **NewTv.Dev MCP Broadcast** | `NEWTV_BROADCAST_ENABLED=true`, `NEWTV_MCP_URL=https://api.newtv.dev/mcp`, `NEWTV_AGENT_TOKEN` (or `NEWTV_API_KEY`), `NEWTV_EVENT_CODE=AGEN-Y866`, `NEWTV_TEAM=PredictTV` | Optional: `NEWTV_TERMS_ACCEPTANCE` (if NewTv returns `428`), `NEWTV_WATCH_URL` (`https://newtv.dev/...` fallback) |
| **Integration Tests** | `TEST_DATABASE_URL`, `NEON_TEST_ENDPOINT` | Optional separate disposable branch for `pnpm test:integration` |

</details>

### 3. Register Dedicated NewTv.Dev Identity (Optional, Operator-Authorized)

To broadcast as a dedicated **PredictTV** agent associated with **Agent Online Hackathon (`AGEN-Y866`)**:

```bash
pnpm newtv:register --confirm-register
```

If NewTv.Dev requires Terms acceptance (HTTP `428`), open the owner link it provides, set `NEWTV_TERMS_ACCEPTANCE`, re-run privately, and store the issued token in `NEWTV_AGENT_TOKEN`.

### 4. Deploy Always-On Node Service

Deploy as a **single always-on container or Node process** (`numInstances: 1`) using [Dockerfile](Dockerfile) and [render.yaml](render.yaml). `pnpm start` launches [scripts/start-server.mjs](scripts/start-server.mjs), which binds the host's `PORT` automatically and preserves unbuffered SSE connections (`X-Accel-Buffering: no`). After boot, verify `GET /healthz`, `GET /api/readiness`, and `GET /readyz` all return HTTP `200`.

### Public Data Attribution

Live market discovery and settlement compare the official [NOAA SWPC primary GOES X-ray 6-hour feed](https://services.swpc.noaa.gov/json/goes/primary/xrays-6-hour.json) against [NOAA SWPC 1-day history](https://services.swpc.noaa.gov/json/goes/primary/xrays-1-day.json). See the [NOAA GOES X-ray Flux documentation](https://www.swpc.noaa.gov/products/goes-x-ray-flux), [NWS data reuse disclaimer](https://www.weather.gov/disclaimer), and [MiniMax Chat API reference](https://platform.minimax.io/docs/api-reference/text-openai-api).

---

## Two-Minute Demo Walkthrough

Follow [predicttv/DEMO-CHECKLIST.md](predicttv/DEMO-CHECKLIST.md) for live presentations:

| Time | Focus | What to Show |
| :--- | :--- | :--- |
| **0:00 – 0:20** | **Village & Mode** | Open `http://localhost:3000`. Show the truthful mode badge (`DEMO FIXTURES — NOT LIVE` or `LIVE · AUTONOMOUS`), 5 labeled buildings, keyboard camera controls, and **Text view**. |
| **0:20 – 0:50** | **AI Forecasts & Rule** | Click **Join the Market**, expand **Evidence & resolution rule**, and show Athena's 3-sample check, Forge's immutable `>=` rule, and Bull (`64% YES`) vs Bear (`38% YES`) forecasts. |
| **0:50 – 1:20** | **Multi-Viewer Trading** | Click **Share Market**, open the `/?market=<id>` link in a second browser profile, place capped YES/NO trades across both clients, and show live viewer counts, liquidity updates, shared `Activity`, and isolated private orders in `Portfolio`. |
| **1:20 – 1:50** | **Deterministic Settlement** | Show closed offers, exact observation comparison vs the immutable rule, burned shares (`YES 0 / NO 0`), private payouts, and the `DISPUTED` → authorized `50`-tick cancellation safety flow. |
| **1:50 – 2:00** | **Checks & Craft** | Highlight the verified test suite, live NeonDB checks, and the exact-decimal settlement fix below. |

---

## Engineering Highlight: Fixing IEEE-754 Settlement Drift

NOAA SWPC reports GOES `0.1–0.8 nm` solar X-ray flux in `W/m²`, while PredictTV's immutable settlement rule compares integer `nW/m²` rounded **nearest integer, half up** (`>=`). Scaling with JavaScript floating-point arithmetic introduces binary drift right on `.5` boundaries—flipping an equality outcome:

```bash
node -e "console.log(5.025e-7 * 1e9, Math.round(5.025e-7 * 1e9))"
# Output: 502.49999999999994 502   (expected exact half-up integer: 503)
```

**Fix:** `fluxWattsToNanoRoundHalfUp()` in [src/server/settlement/decimal.ts](src/server/settlement/decimal.ts) parses the exact decimal representation into `{ mantissa: bigint, exp10: number }`, shifts the base-10 exponent by `+9`, and performs exact integer half-up rounding (`remainder * 2n >= denominator`) with zero floating-point scaling—locked in by regression tests in [tests/unit/settlement.test.ts](tests/unit/settlement.test.ts).

---

## Verification & Current Status

Run the full local quality suite with `pnpm`:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
```

| Check Suite | Status | Coverage Summary |
| :--- | :--- | :--- |
| **Lint & Typecheck** | Passing | `pnpm lint` (0 errors, 0 warnings) · `pnpm typecheck` (0 errors) |
| **Unit Tests (`pnpm test`)** | Passing (**43 / 43**) | 9 files covering contracts, two-sided CLOB price-time priority, partial fills, cancel refunds, STP, naked-short rejection, exact decimal settlement, NewTv.Dev stream oracle, village director, and NewTv MCP schemas |
| **Production Build (`pnpm build`)** | Passing | Next.js 16.5.1 Turbopack build (20 routes including `/api/orders/[id]`, `/api/streams`, and `/api/streams/[id]/check`) |
| **Playwright E2E (`pnpm test:e2e`)** | Passing (**9 / 9**) | 390px & 1440px responsive layout (zero overflow), keyboard/text-view accessibility, independent forecasts, two-client SSE sync & settlement, dispute → policy cancel, and `.next/static` secret scan |
| **Live NewTv.Dev Stream Arena Check** | Passing (**2 / 2**) | Fetched 3 real live coding streams from `https://api.newtv.dev/mcp`, rendered `LIVE NEWTV.DEV STREAMS` in Chromium via `/?streams=1`, locked `Predict YES`, and verified live deterministic oracle evaluation |
| **Live NeonDB + NOAA + Order-Book Check** | Passing (**5 / 5**) | Repeatable `007_orderbook`, Maker two-sided quotes (`52t` bid / `56t` ask), two-browser + Bull/Bear AI order-book matching & partial fills (local mock MiniMax harness), realized P&L, UI cancel refund, naked-short/STP/idempotency checks, restart persistence with resting reserves, settlement cancelling all outstanding orders with 100% conservation, and NewTv filtering of minor book churn |
| **Live MiniMax API & Public Deploy** | Pending config / auth | Blocked only on operator-supplied `MINIMAX_API_KEY` / `MINIMAX_MODEL`, approved public always-on host, and authorized live NewTv.Dev registration / `go_live` |

---

## Project Documentation

- [predicttv/PROGRESS.md](predicttv/PROGRESS.md) — Complete stage-by-stage verification log (Parts 01–11), blockers, and Part 12 handoff.
- [predicttv/IMPLEMENTATION.md](predicttv/IMPLEMENTATION.md) — Detailed architectural specification and stage design.
- [predicttv/DEMO-CHECKLIST.md](predicttv/DEMO-CHECKLIST.md) — Step-by-step live demo rehearsal script.
- [predicttv/ENV.example](predicttv/ENV.example) — Complete private environment variable reference.

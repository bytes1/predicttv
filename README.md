# PredictTV

The Next.js application lives at the workspace root. The design and stage specifications are in [predicttv](predicttv/IMPLEMENTATION.md). Run all commands here, including commands that older notes place in web/.

## Part 07 · Close and settle one episode

Use Node 22.22.0 and pnpm 10.27.0. Run `pnpm install --frozen-lockfile`, then `pnpm dev`. Open http://localhost:3000. No credentials are required.

Drag to orbit the village. Scroll or use the zoom and reset buttons. Select a building or its label to open a panel. Text view keeps the same controls without WebGL. Citizen movements follow public events and respect reduced motion. The scene uses original procedural Three.js geometry.

Open Exchange or Markets to inspect the solar readings, reviewed threshold, independent forecasts, and settlement outcome/evidence. Expand the rule for UTC times and the published cancellation policy. Select an ask and enter whole shares and a maximum price. Each account starts with 1,000 fictional credits. Portfolio shows private positions and private settlement payouts. Activity shows public decisions, anonymous fills, and settlement events. Default fixture readings, forecasts, and test settlements are explicitly labeled as simulated and distinct from verified live observations.

## Optional live episode and settlement

Use a confirmed development branch with all four migrations (`001_foundation`, `002_market`, `003_episode`, `004_settlement`) and seed data. Keep AGENT_RUNTIME_ENABLED unset for offline use. Enabling the worker spends MiniMax credits. With APP_MODE=live, configure MINIMAX_API_KEY, MINIMAX_MODEL, ADMIN_SECRET (at least 32 random characters) and set AGENT_RUNTIME_ENABLED=true before server startup. The only supported MINIMAX_BASE_URL is https://api.minimax.io/v1. The model must support the [MiniMax chat API](https://platform.minimax.io/docs/api-reference/text-openai-api) with reasoning_split. MINIMAX_MAX_CALLS_PER_HOUR, MINIMAX_MAX_CALLS_PER_DAY and MINIMAX_MAX_TOKENS_PER_CALL default to 12, 24 and 2048. Six decisions, at most one retry each. No model is invoked by a viewer or during settlement.

The single episode job and persisted `settlement_jobs` worker start independently of visitors. On startup and every tick, overdue close and settlement work recovers before new trading. GET /api/admin/runtime requires a Bearer ADMIN_SECRET and returns redacted episode and settlement job status. POST with the same authorization and X-Runtime-Action set to `pause`, `resume`, or `cancel` controls the worker. Pausing invalidates active leases on both episode and settlement jobs. `cancel` requires JSON `{ marketId, policyReason }` (`SOURCE_UNAVAILABLE`, `DISPUTE_UNRESOLVABLE`, or `OPERATOR_EMERGENCY`) and performs an authorized cancellation under the published policy. Finished, failed and rejected episode jobs are terminal. Rehearse a new episode on a fresh disposable branch. The server never resets a branch.

The live adapter compares [NOAA SWPC GOES readings](https://services.swpc.noaa.gov/json/goes/primary/xrays-6-hour.json) with [one-day history](https://services.swpc.noaa.gov/json/goes/primary/xrays-1-day.json). See the [instrument description](https://www.swpc.noaa.gov/products/goes-x-ray-flux) and [NWS data reuse terms](https://www.weather.gov/disclaimer). Source time is the NOAA time_tag, not a separately reported publication time. Retrieval is recorded separately. Only three matching consecutive completed long-band flux samples from one satellite are accepted for launch. At the server deadline (`clock_timestamp() >= close_at`), orders stop, remaining Maker offers cancel, and Maker share reserves release atomically. After the one-minute observation window finishes, Oracle fetches the completed observation outside database locks, revalidates the immutable rule and `ruleHash`, and compares exact decimal values rounded half-up to integer nW/m² with `>=` inclusivity. Missing, stale, contradictory evidence, or rule mismatch produces `DISPUTED` with no automatic settlement. Final YES/NO settlement pays 100 ticks per winning share and 0 per losing share; authorized policy cancellation pays 50 ticks per YES and NO share. Evidence (`resolutions`), `credit_journal`, `redemptions`, burned shares, zeroed collateral/supplies, and public events commit atomically exactly once.

The fixture uses 100 pairs backed by 10,000 ticks from Maker, with initial asks of 56 ticks for YES and 47 for NO. It closes 24 hours after initialization. Orders are buy-only, immediate-or-cancel, with a 1–99 tick cap and 1–1,000 shares. The account must cover the full cap. Only filled shares cost credits. No resale or real funds.

GET /api/markets lists the active or latest episode market (including state and settlement evidence). GET /api/markets/{id} and /api/markets/{id}/book show availability and resolution evidence. GET /api/me/positions?marketId={id} requires a session and includes any private settlement redemption. POST /api/orders requires the same origin, session, CSRF and idempotency headers plus JSON fields marketId, outcome, side (BUY), tif (IOC), quantity and limitTick. Retry an uncertain request with its original key and payload.

Default fixture mode uses process memory. Restarting clears the fixture accounts and events. Use the exact origin http://localhost:3000 or set APP_ORIGIN to your chosen origin without a trailing slash. HTTPS is required outside loopback. Production cookies use Secure and HttpOnly. No browser-facing environment variables are needed.

## Neon setup

Use ignored .env.local for development. Never use production endpoints here. Confirm disposable Neon branches in the console first. This code checks the endpoint IDs you supply and cannot independently inspect branch labels.

1. Set DATABASE_URL to the development pooled URL and DATABASE_URL_DIRECT to the same development database's direct URL. Require sslmode=require or verify-full. Set NEON_DEV_ENDPOINT to the exact ep- identifier without the pooler suffix or domain.
2. Run `pnpm db:migrate` then `pnpm db:seed`. Both commands are repeatable. The migration uses a checksum and transaction advisory lock across all four migrations (`001_foundation` through `004_settlement`). No migration runs during app startup.
3. Set APP_MODE=live, APP_ORIGIN and a private random SESSION_SECRET of at least 32 characters, then restart. This enables PostgreSQL persistence only. Model calls and background workers remain disabled until AGENT_RUNTIME_ENABLED=true.
4. For `pnpm test:integration`, provide the development identities plus a distinct direct TEST_DATABASE_URL and NEON_TEST_ENDPOINT via environment variables or .env.test.local. The suite skips without test settings and rejects partial or overlapping identities. Use a fresh disposable test branch with no open market for each run. The concurrency and settlement tests leave their markets and redemptions on that branch. The live application never launches the fixture.

## Protocol

GET /api/csrf provides a browser proof. POST /api/session uses an empty body, exact Origin, X-CSRF-Token and a UUID Idempotency-Key retained across retries. GET /api/me requires the private session cookie. Sessions expire after seven days. Signup limits are per process and browser. Use a single long-running Node service.

GET /api/world returns a consistent cursor and up to 20 public events. GET /api/events?after=0 streams committed events with Last-Event-ID precedence. One shared poller serves active clients with a 100-event replay window and 15-second heartbeats. Gaps trigger a fresh snapshot. Disconnected clients poll every five seconds while retrying the stream.

## Verification

Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build`. After building, run `pnpm exec playwright install chromium` if needed and `pnpm test:e2e`. Playwright starts its own production server on 127.0.0.1:4321. Use `pnpm start` for a separate production preview on port 3000.

| Endpoint | Meaning |
| --- | --- |
| /api/health and /healthz | Process up, HTTP 200 |
| /api/readiness | Shell ready, HTTP 200 for default or explicit fixture mode |
| /readyz | HTTP 503 in fixture mode, 200 only after the live schema and seed checks pass |

Live readiness checks require valid configuration, schema and seed data. All status responses are uncached. Only the fixture path has been verified locally.

See [progress](predicttv/PROGRESS.md) for checks and handoff.

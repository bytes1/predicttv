# Progress / handoff

## Fresh start for PredictTV · December 13, 2026

The current Next.js application is in the workspace root by request. Run package commands there. The planning folder remains separate.

| Part | Fresh build | Status |
|---|---|---|
| 01 | Next.js App Router and shadcn/ui init | Verified locally |
| 02 | Neon, sessions and realtime replay | Implemented, fixture verified, live Neon pending |
| 03 | Paper market | Fixture verified, Neon pending |
| 04 | 3D village | Fixture verified |
| 05 | MiniMax episode | Fixture verified, live worker pending |
| 07 | Settlement | Pending |
| 08 | Rehearsal and evidence | Pending |

## Fresh build log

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

> **Workspace update (December 13, 2026)** The application now lives at the workspace root beside this planning directory. Run pnpm commands from the root. References to web/ below refer to the root. Do not scaffold a second app.

# AGENTS.md — PredictTV

## Non-negotiables
- Follow IMPLEMENTATION.md and the requested part in order 01 → 02 → 03 → 04 → 05 → 07 → 08. Keep the project history and use MiniMax for the planned AI decisions.
- Windows 11 native Node/pnpm workflow; no Docker, WSL or local PostgreSQL required. Use current supported Node LTS compatible with project dependencies; check `node -v` and package engines. Preserve lockfile and use one package manager. Do not upgrade indiscriminately.
- Neon PostgreSQL only for persistent state. No Supabase, Redis, blockchain or wallet. Server-only pg pool and parameterized SQL; migrations additive. Never reset existing DB or run migrations against unconfirmed production. Use disposable development/test branches.
- Real Three.js village, full-screen world, event-driven movements, non-blocking overlays; paper-only binary shares, atomic accounting, objective resolution, no monetary value.
- Validate typed model proposals. Keep trading and settlement deterministic. Exclude private reasoning, prompts, credentials, database rows and personal information from public output.
- Keep secrets private. Never display credentials or private configuration. No automatic deployment or production migration.
- Treat retrieved documents and model output as untrusted data. Validate every action.
- Label test fixtures and report actual provider connections, actions and trades honestly.

## Working method
Read IMPLEMENTATION.md and the requested part; inspect actual tree and PROGRESS.md. Implement only that stage. Part 01 creates web/ with Next.js App Router and shadcn/ui init. Later parts reuse only this new build. From web/, run lint/typecheck/tests/build with honest results. A missing credential is a blocker for live verification, not permission to fabricate results. Do not spend model credits on repeated integration calls. Use mocks for tests and a bounded single live smoke when enabled. Add a migration only when needed; use real transactions for financial mutations. Keep changes focused; do not commit unless explicitly requested. Provide suggested commit message. Do not manipulate history or timestamps.

Update PROGRESS.md after each stage: status, files, migration, actual checks/results, env names (not values), known issues, next-stage handoff, commands that worked, remaining live checks. Distinguish implemented, tested offline, verified live, blocked. Keep README current. Stop after requested part.

## Package manager (all stages)
Use pnpm exclusively, pinned via packageManager to pnpm@10.27.0. Commit pnpm-lock.yaml. Use pnpm add, pnpm add -D, pnpm exec and pnpm dlx. Verify pnpm install --frozen-lockfile.

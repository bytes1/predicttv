# PredictTV implementation plan

**Watch the future unfold.**

The Next.js App Router, TypeScript, Tailwind CSS and shadcn/ui application is at the workspace root. See [setup and checks](../README.md).

## Where to start

1. Read [AGENTS.md](AGENTS.md) and [the handoff](PROGRESS.md).
2. Read [IMPLEMENTATION.md](IMPLEMENTATION.md) for scope and the acceptance criteria. Follow the individual part files. The previous detailed technical design remains in the same file for later reference.
3. Run pnpm 10.27.0 from the root. See the handoff for outstanding Neon checks.
4. Use the [demo checklist](DEMO-CHECKLIST.md) for rehearsal.

## Implementation order

| Part | Deliverable | Status |
|---|---|---|
| [01](parts/01.md) | Next.js App Router, shadcn/ui and status endpoints | Verified locally |
| [02](parts/02.md) | Prove a private session and two synchronized clients | Live Neon verified |
| [03](parts/03.md) | One collateralized paper market and a real fill | Live Neon concurrent trading verified |
| [04](parts/04.md) | Show the episode, quotes and participation in the village | Isometric town + agent communication verified |
| [05](parts/05.md) | Discover one source and generate an independently reviewed forecast | Fixture verified, live MiniMax credentials pending |
| [07](parts/07.md) | Close, verify and settle once | Live Neon atomic settlement verified |
| [08](parts/08.md) | Rehearse, document and present the evidence | Live Neon + NewTv MCP outbox verified, MiniMax/host pending |

The numbering preserves earlier handoffs. Do not automatically start another part. All credits are free, fictional, non-redeemable and non-transferable outside matched paper trades. No real-money prizes for trading.

# Historical Bolt prompt · optional reference only

This was a proposed starting prompt. It is not evidence that Bolt was used. Do not execute it to recreate the project or import an existing build. The current scope are in IMPLEMENTATION.md.

## Design reference

Build a fresh project named PredictTV, a live 3D AI-citizen prediction-market village. Start from scratch with React, TypeScript, Vite, Tailwind and shadcn/ui where compatible, Three.js via React Three Fiber and Drei. Do not import existing project logic or reuse any earlier application. Use pnpm and retain the lockfile. Do not set up Supabase or store any secrets in browser code. Backend will use Neon Postgres and MiniMax later.

Make the homepage a beautiful edge-to-edge 3D isometric world, not a generic dashboard. Create a compact original stylized village on grassy terrain with a winding path, stone fountain, newsroom with blue roof, research observatory, council pavilion, exchange with amber roof, oracle tower, trees, lamp posts, animated water and miniature citizens with distinctive colors and names. Use procedural geometry, not heavy asset packs. Provide orbit/pan/zoom, click building/agent, focus and return-to-overview camera. Add a Director mode that follows actual activity events, not random fake actions. Add responsive collapsible overlay panels: top-left PredictTV wordmark + status, bottom activity ticker, right market detail with YES/NO, order ticket and order book, and compact portfolio/leaderboard overlay. Don't obscure the village. Design for desktop and mobile with accessible controls and reduced-motion support. Use warm natural colors, subtle ambient animation, and restrained typography.

Create typed domain interfaces for market summaries, public village events, agents and orders. Provide a clearly marked `DEMO FIXTURES — not live` state for initial visual development. No fabricated current news or live transactions. Create a thin frontend API client interface to be replaced by actual backend calls; no fake authentication. Never expose database or MiniMax credentials. No blockchain or real money; label all balances as paper credits. Buttons should either work against fixture data or be explicitly disabled with a reason.

Deliver readable source and verify pnpm dev and the production build. Keep secrets out of the project.

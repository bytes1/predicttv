export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build" &&
    process.env.APP_MODE === "live" &&
    process.env.AGENT_RUNTIME_ENABLED === "true"
  ) {
    const { runtime } = await import("./server/runtime");
    const { start } = await import("./server/agents/worker");
    try {
      const { pool, store } = runtime();
      if (pool && (await store.ready())) start(pool);
    } catch {
      console.warn("Episode worker unavailable. Check readiness.");
    }
  }
}

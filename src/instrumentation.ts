export async function register() {
  const workerEnabled =
    process.env.AGENT_RUNTIME_ENABLED === "true" ||
    process.env.NEWTV_BROADCAST_ENABLED === "true" ||
    process.env.SETTLEMENT_WORKER_ENABLED === "true";
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build" &&
    process.env.APP_MODE === "live" &&
    workerEnabled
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

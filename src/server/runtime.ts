import "server-only";
import { randomBytes } from "node:crypto";
import { endpoint, poolFor } from "./db/connection";
import { NeonStore } from "./db/store";
import { Fixture } from "./store";
import { Sessions, originFor } from "./auth";
import { Hub } from "./stream";
import { PgExchange } from "./db/exchange";
import type { Exchange } from "./exchange";

function createRuntime() {
  const mode = process.env.APP_MODE ?? "fixture";
  if (mode !== "fixture" && mode !== "live") throw Error("Invalid mode");
  const fixture = mode === "fixture";
  const origin = originFor(process.env.APP_ORIGIN, fixture);
  const secret = fixture
    ? randomBytes(32).toString("hex")
    : process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw Error("Missing session secret");
  const pool=fixture?null:poolFor(endpoint(process.env.DATABASE_URL,true));
  const store=pool?new NeonStore(pool):new Fixture();
  const exchange:Exchange=store instanceof Fixture?store.launchDemo():new PgExchange(pool!);
  return {
    pool,
    exchange,
    store,
    sessions: new Sessions(store, origin, secret),
    hub: new Hub(store),
  };
}
const state = globalThis as typeof globalThis & {
  predictRuntime?: ReturnType<typeof createRuntime>;
};
export function runtime() {
  return (state.predictRuntime ??= createRuntime());
}

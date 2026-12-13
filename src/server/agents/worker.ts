import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { transaction } from "../db/connection";
import { runBroadcast } from "../db/broadcast";
import { launch, PgExchange } from "../db/exchange";
import { runSettlement } from "../db/settlement";
import { seeds } from "../db/setup";
import { launchSchema } from "../../shared/market";
import { agentOrder, assemble, roles, type Role } from "./episode";
import { decisionEvent } from "./events";
import { checkSource, discover } from "./source";
import {
  agentTradeDecision,
  configuration,
  modelDecision,
  type AgentTradeContext,
} from "./model";

export const claimSQL = `UPDATE episode_job SET status='running',lease_token=$1,
 lease_until=clock_timestamp()+interval '90 seconds',updated_at=now(),attempts=attempts+1
 WHERE singleton AND NOT paused AND status IN ('pending','running') AND attempts<4
 AND next_run_after<=clock_timestamp()
 AND (lease_until IS NULL OR lease_until<clock_timestamp()) RETURNING *`;

export function budgetOK(
  hour: number,
  day: number,
  tries: number,
  limits: { hour: number; day: number },
) {
  return hour < limits.hour && day < limits.day && tries < 2;
}

const roleAgentStatus: Record<Role, { agent: string; status: string }> = {
  Scout: { agent: "Scout", status: "scanning" },
  Athena: { agent: "Athena", status: "researching" },
  Forge: { agent: "Forge", status: "proposing" },
  Review: { agent: "Athena", status: "reviewing" },
  Bull: { agent: "Bull", status: "forecasted" },
  Bear: { agent: "Bear", status: "forecasted" },
};

async function setAgentStatus(
  c: PoolClient | Pool,
  role: string,
  status: string,
) {
  if (role === "Sentinel") return;
  await c.query(
    `UPDATE agents SET enabled=true,public_status=$2,last_action_at=clock_timestamp()
     WHERE role=$1`,
    [role, status],
  );
}

export async function prepareNextEpisode(
  pool: Pool,
  options: { ignoreCooldown?: boolean } = {},
): Promise<boolean> {
  return transaction(pool, async (c) => {
    const job = (
      await c.query(
        `SELECT market_id,paused,status,source_hash,rule_hash,
         (clock_timestamp()>=next_run_after) AS cooldown_done
         FROM episode_job WHERE singleton FOR UPDATE`,
      )
    ).rows[0];
    if (!job || job.paused) return false;
    if (!["complete", "rejected", "failed"].includes(job.status)) return false;
    if (!options.ignoreCooldown && !job.cooldown_done) return false;

    const active = (
      await c.query(
        `SELECT
          EXISTS(SELECT 1 FROM markets WHERE state IN ('OPEN','CLOSED')) AS active_market,
          EXISTS(SELECT 1 FROM settlement_jobs WHERE phase IN ('close','verify')) AS active_settlement`,
      )
    ).rows[0];
    if (active?.active_market || active?.active_settlement) return false;

    if (job.source_hash) {
      await c.query(
        `INSERT INTO episode_history(market_id,source_hash,rule_hash,status)
         VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [job.market_id, job.source_hash, job.rule_hash ?? null, job.status],
      );
    }

    await c.query(
      `UPDATE episode_job
       SET market_id=gen_random_uuid(),
           status='pending',
           lease_token=NULL,
           lease_until=NULL,
           attempts=0,
           source=NULL,
           source_hash=NULL,
           rule_hash=NULL,
           close_at=NULL,
           decisions='{}',
           calls='{}',
           last_error=NULL,
           next_run_after=clock_timestamp(),
           updated_at=now()
       WHERE singleton`,
    );
    await c.query(
      "UPDATE agents SET enabled=true,public_status='idle' WHERE role<>'Sentinel'",
    );
    await c.query(
      `UPDATE broadcast_sessions
       SET status='idle',broadcast_id=NULL,broadcast_key_enc=NULL,watch_url=NULL,lease_token=NULL,lease_until=NULL,updated_at=now()
       WHERE singleton AND status='ended'`,
    );
    return true;
  });
}

export interface EpisodeDeps {
  discover?: typeof discover;
  decide?: typeof modelDecision;
  tradeDecide?: typeof agentTradeDecision;
  config?: ReturnType<typeof configuration>;
  now?: () => number;
}

export async function runEpisode(pool: Pool, deps: EpisodeDeps = {}) {
  const config = deps.config ?? configuration();
  const clock = deps.now ?? Date.now;
  const discoverFn = deps.discover ?? discover;
  const decideFn = deps.decide ?? modelDecision;

  const token = randomUUID();
  const job = (await pool.query(claimSQL, [token])).rows[0];
  if (!job) return false;
  const id = job.market_id as string;

  async function fence(c: PoolClient) {
    const held = await c.query(
      `UPDATE episode_job SET lease_until=clock_timestamp()+interval '90 seconds',
       last_heartbeat_at=clock_timestamp(),updated_at=now()
       WHERE singleton AND status='running' AND NOT paused AND lease_token=$1
         AND lease_until>clock_timestamp() RETURNING calls`,
      [token],
    );
    if (!held.rowCount) throw Error("Lease expired");
    return held.rows[0].calls;
  }

  async function finish(
    status: "complete" | "failed" | "rejected",
    errorCode: string | null = null,
  ) {
    const cooldown = status === "complete" ? "60 seconds" : "120 seconds";
    await pool.query(
      `UPDATE episode_job
       SET status=$2,
           lease_token=NULL,
           lease_until=NULL,
           last_error=$3,
           next_run_after=clock_timestamp()+$4::interval,
           episodes_completed=episodes_completed+CASE WHEN $2='complete' THEN 1 ELSE 0 END,
           updated_at=now()
       WHERE lease_token=$1 AND NOT paused AND lease_until>clock_timestamp()`,
      [token, status, errorCode, cooldown],
    );
  }

  try {
    const existing = (
      await pool.query("SELECT id,spec FROM markets WHERE state='OPEN'")
    ).rows[0];
    if (existing && existing.id !== id) {
      await finish("rejected", "OPEN_MARKET_EXISTS");
      return true;
    }
    let spec = existing ? launchSchema.parse(existing.spec) : undefined;
    if (!spec) {
      await setAgentStatus(pool, "Scout", "scanning");
      const s = job.source
        ? checkSource(job.source, clock())
        : await discoverFn();

      if (!job.source) {
        const duplicate = (
          await pool.query(
            "SELECT 1 FROM episode_history WHERE source_hash=$1",
            [s.hash],
          )
        ).rows.length;
        if (duplicate) {
          await pool.query(
            `UPDATE episode_job
             SET status='pending',lease_token=NULL,lease_until=NULL,attempts=0,
                 next_run_after=clock_timestamp()+interval '60 seconds',
                 last_error='AWAITING_NEW_SOURCE',updated_at=now()
             WHERE singleton AND lease_token=$1`,
            [token],
          );
          await setAgentStatus(pool, "Scout", "idle");
          return false;
        }
      }

      const closeAt = new Date(
        job.close_at ?? (Math.floor(clock() / 60000) + 9) * 60000,
      ).toISOString();

      if (!job.source) {
        await transaction(pool, async (c) => {
          await fence(c);
          await c.query(
            "UPDATE episode_job SET source=$1,source_hash=$2,close_at=$3 WHERE singleton",
            [s, s.hash, closeAt],
          );
        });
      }

      const answers = job.decisions;
      for (const role of roles) {
        if (answers[role]) continue;
        const { agent, status: activeStatus } = roleAgentStatus[role];
        await setAgentStatus(pool, agent, activeStatus);
        for (let attempt = 0; attempt < 2; attempt++) {
          checkSource(s, clock());
          if (clock() >= Date.parse(closeAt)) throw Error("EXPIRED");
          const usage = await transaction(pool, async (c) => {
            const calls = await fence(c);
            const counts = (
              await c.query(`SELECT count(*)::int AS day,count(*) FILTER(WHERE started_at>now()-interval '1 hour')::int AS hour
            FROM model_usage WHERE started_at>now()-interval '24 hours'`)
            ).rows[0];
            if (!budgetOK(counts.hour, counts.day, calls[role] ?? 0, config))
              throw Error("CALL_LIMIT");
            calls[role] = (calls[role] ?? 0) + 1;
            await c.query("UPDATE episode_job SET calls=$1 WHERE singleton", [
              calls,
            ]);
            return (
              await c.query(
                "INSERT INTO model_usage(role,model) VALUES($1,$2) RETURNING id",
                [role, config.model],
              )
            ).rows[0].id;
          });
          let result;
          try {
            result = await decideFn(role, s, closeAt, answers, config);
          } catch {
            if (attempt) throw Error("PROVIDER_FAILED");
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
          const { answer, tokens } = result;
          const rejected =
            ("approve" in answer && !answer.approve) ||
            ("select" in answer && !answer.select);
          answers[role] = answer;
          await transaction(pool, async (c) => {
            await fence(c);
            await c.query(
              "UPDATE model_usage SET succeeded=true,tokens=$1 WHERE id=$2",
              [tokens, usage],
            );
            await c.query(
              "UPDATE episode_job SET decisions=$1 WHERE singleton",
              [answers],
            );
            await setAgentStatus(c, agent, activeStatus);
            if (rejected) {
              await c.query(
                `INSERT INTO episode_history(market_id,source_hash,rule_hash,status)
                 VALUES($1,$2,NULL,'rejected') ON CONFLICT DO NOTHING`,
                [id, s.hash],
              );
              await c.query(
                `UPDATE episode_job
                 SET status='rejected',lease_token=NULL,lease_until=NULL,
                     next_run_after=clock_timestamp()+interval '120 seconds',
                     last_error='PROPOSAL_REJECTED',updated_at=now()
                 WHERE singleton`,
              );
            } else {
              await publish(c, role, id);
            }
          });
          if (rejected) return true;
          break;
        }
      }
      spec = assemble(id, s, closeAt, answers, clock());
      const hash = spec.episode!.ruleHash;
      await launch(pool, spec, async (c) => {
        await fence(c);
        const dupRule = (
          await c.query("SELECT 1 FROM episode_history WHERE rule_hash=$1", [
            hash,
          ])
        ).rows.length;
        if (dupRule) throw Error("DUPLICATE_RULE");
        await c.query("UPDATE episode_job SET rule_hash=$1 WHERE singleton", [
          hash,
        ]);
        await setAgentStatus(c, "Maker", "quoting");
        await setAgentStatus(c, "Echo", "narrating");
      });
      await new PgExchange(pool).quoteMaker(id, 25);
    }
    if (!spec.episode || spec.fixture) throw Error("INVALID_EPISODE");
    for (const name of ["Bull", "Bear"] as const) {
      const order = agentOrder(id, spec.episode[name]);
      if (order && clock() < Date.parse(spec.closeAt)) {
        const actor = seeds.find((seed) => seed.name === name)!.id;
        await new PgExchange(pool).placeOrder(actor, id, order, async (c) => {
          await fence(c);
          await setAgentStatus(c, name, "forecasted");
        });
      }
    }
    await pool.query(
      `INSERT INTO episode_history(market_id,source_hash,rule_hash,status)
       VALUES($1,$2,$3,'complete') ON CONFLICT DO NOTHING`,
      [id, spec.episode.source.hash, spec.episode.ruleHash],
    );
    await finish("complete");
    return true;
  } catch (err) {
    const code =
      err instanceof Error
        ? err.message.replace(/[^A-Z0-9_]/gi, "_").slice(0, 48)
        : "EPISODE_FAILED";
    await finish("failed", code);
    return true;
  }
}

async function publish(c: PoolClient, role: Role, market: string) {
  const { rows } = await c.query(
    "UPDATE event_cursor_lock SET cursor_id=cursor_id+1 WHERE singleton RETURNING cursor_id::text",
  );
  const e = decisionEvent(role, rows[0].cursor_id, market);
  await c.query("INSERT INTO events(id,public_payload) VALUES($1,$2)", [
    e.id,
    e,
  ]);
}

export async function runAgentTradingRound(
  pool: Pool,
  deps: Pick<EpisodeDeps, "tradeDecide" | "config" | "now"> = {},
): Promise<number> {
  const config = deps.config ?? configuration();
  const clock = deps.now ?? Date.now;
  const tradeDecideFn = deps.tradeDecide ?? agentTradeDecision;
  const paused = (
    await pool.query("SELECT paused FROM episode_job WHERE singleton")
  ).rows[0]?.paused;
  if (paused) return 0;

  const exchange = new PgExchange(pool);
  const market = await exchange.market();
  if (!market || !market.open || !market.book) return 0;

  // Keep Maker's bounded two-sided inventory-backed bids refreshed on live markets.
  await exchange.quoteMaker(market.id, 25);

  let executed = 0;
  for (const name of ["Bull", "Bear"] as const) {
    if (clock() >= Date.parse(market.closeAt)) break;
    const actor = seeds.find((s) => s.name === name)!.id;
    const acct = (
      await pool.query(
        "SELECT available_ticks::text AS avail FROM accounts WHERE participant_id=$1",
        [actor],
      )
    ).rows[0];
    if (!acct) continue;

    // Respect global hourly & daily MiniMax model-call limits before calling the provider.
    const counts = (
      await pool.query(
        `SELECT count(*)::int AS day,
                count(*) FILTER(WHERE started_at>now()-interval '1 hour')::int AS hour,
                count(*) FILTER(WHERE role=$1 AND started_at>now()-interval '60 seconds')::int AS recent
         FROM model_usage WHERE started_at>now()-interval '24 hours'`,
        [name + ":trade"],
      )
    ).rows[0];
    if (
      counts.recent > 0 ||
      counts.hour >= config.hour ||
      counts.day >= config.day
    ) {
      continue;
    }

    const pos = await exchange.position(actor, market.id);
    const openOrders = pos.openOrders ?? [];
    const ctx: AgentTradeContext = {
      marketId: market.id,
      question: market.question,
      closeAt: market.closeAt,
      availableTicks: acct.avail,
      positions: {
        YES: pos.YES,
        NO: pos.NO,
        yesReserved: pos.yesReserved ?? 0,
        noReserved: pos.noReserved ?? 0,
      },
      openOrders: openOrders.map((o) => ({
        id: o.id,
        side: o.side,
        outcome: o.outcome,
        limitTick: o.limitTick,
        remainingQty: o.remainingQty,
      })),
      quotes: {
        YES: {
          bestBid: market.book.YES.bestBid?.price ?? null,
          bestAsk: market.book.YES.bestAsk?.price ?? null,
          lastPrice: market.book.YES.lastPrice,
        },
        NO: {
          bestBid: market.book.NO.bestBid?.price ?? null,
          bestAsk: market.book.NO.bestAsk?.price ?? null,
          lastPrice: market.book.NO.lastPrice,
        },
      },
    };

    const usageId = (
      await pool.query(
        "INSERT INTO model_usage(role,model) VALUES($1,$2) RETURNING id",
        [name + ":trade", config.model],
      )
    ).rows[0].id;

    try {
      const { action, tokens } = await tradeDecideFn(name, ctx, config);
      await pool.query(
        "UPDATE model_usage SET succeeded=true,tokens=$1 WHERE id=$2",
        [tokens, usageId],
      );
      if (action.action === "ABSTAIN") continue;
      if (action.action === "CANCEL") {
        if (!openOrders.some((o) => o.id === action.orderId)) continue;
        await exchange.cancelOrder(actor, randomUUID(), action.orderId);
        await setAgentStatus(pool, name, "idle");
        executed += 1;
        continue;
      }
      // Enforce bounded exposure: max 20 total held shares per outcome & max 2 open resting orders.
      const held =
        action.outcome === "YES"
          ? pos.YES + (pos.yesReserved ?? 0)
          : pos.NO + (pos.noReserved ?? 0);
      if (action.side === "BUY" && held + action.quantity > 20) continue;
      if (action.tif === "GTC" && openOrders.length >= 2) continue;

      await exchange.placeOrder(actor, randomUUID(), {
        marketId: market.id,
        outcome: action.outcome,
        side: action.side,
        tif: action.tif,
        quantity: action.quantity,
        limitTick: action.limitTick,
      });
      await setAgentStatus(pool, name, "forecasted");
      executed += 1;
    } catch {
      /* bounded failure: agent skips this trading round safely without crashing worker */
    }
  }
  return executed;
}

export async function runWorkerTick(
  pool: Pool,
  options: {
    episodeDeps?: EpisodeDeps;
    runEpisodeEnabled?: boolean;
    runBroadcastEnabled?: boolean;
    ignoreCooldown?: boolean;
    runAgentTrading?: boolean;
  } = {},
) {
  await pool.query(
    "UPDATE episode_job SET last_heartbeat_at=clock_timestamp() WHERE singleton",
  );
  // 1. Recover and close/settle overdue markets before any new discovery or trading.
  await runSettlement(pool);
  // 2. Continuously prepare and execute bounded autonomous MiniMax episodes.
  const episodeEnabled =
    options.runEpisodeEnabled ?? process.env.AGENT_RUNTIME_ENABLED === "true";
  if (episodeEnabled) {
    await prepareNextEpisode(pool, {
      ignoreCooldown: options.ignoreCooldown,
    });
    const ranEpisode = await runEpisode(pool, options.episodeDeps);
    if (!ranEpisode && options.runAgentTrading !== false) {
      await runAgentTradingRound(pool, options.episodeDeps);
    }
  }
  // 3. Publish committed public events via NewTv.Dev MCP outbox when enabled.
  const broadcastEnabled =
    options.runBroadcastEnabled ??
    process.env.NEWTV_BROADCAST_ENABLED === "true";
  if (broadcastEnabled) {
    await runBroadcast(pool);
  }
}

export function start(pool: Pool) {
  const state = globalThis as typeof globalThis & {
    episodeTimer?: ReturnType<typeof setInterval>;
  };
  if (state.episodeTimer) return;
  const rawSeconds = Number(process.env.AGENT_TICK_SECONDS ?? 15);
  const tickMs =
    Number.isFinite(rawSeconds) && rawSeconds >= 5 && rawSeconds <= 300
      ? Math.round(rawSeconds * 1000)
      : 15000;
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      await runWorkerTick(pool);
    } catch {
      console.warn("Autonomous worker tick unavailable");
    } finally {
      busy = false;
    }
  }
  state.episodeTimer = setInterval(tick, tickMs);
  state.episodeTimer.unref();
  void tick();
}

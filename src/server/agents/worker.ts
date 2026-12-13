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
import { configuration, modelDecision } from "./model";

export const claimSQL = `UPDATE episode_job SET status='running',lease_token=$1,
 lease_until=clock_timestamp()+interval '90 seconds',updated_at=now(),attempts=attempts+1
 WHERE singleton AND NOT paused AND status IN ('pending','running') AND attempts<4
 AND (lease_until IS NULL OR lease_until<clock_timestamp()) RETURNING *`;

export function budgetOK(
  hour: number,
  day: number,
  tries: number,
  limits: { hour: number; day: number },
) {
  return hour < limits.hour && day < limits.day && tries < 2;
}
export async function runEpisode(pool: Pool) {
  const config = configuration();
  const token = randomUUID();
  const job = (await pool.query(claimSQL, [token])).rows[0];
  if (!job) return;
  const id = job.market_id;
  async function fence(c: PoolClient) {
    const held = await c.query(
      `UPDATE episode_job SET lease_until=clock_timestamp()+interval '90 seconds',updated_at=now()
    WHERE singleton AND status='running' AND NOT paused AND lease_token=$1 AND lease_until>clock_timestamp() RETURNING calls`,
      [token],
    );
    if (!held.rowCount) throw Error("Lease expired");
    return held.rows[0].calls;
  }
  async function finish(status: string) {
    await pool.query(
      `UPDATE episode_job SET status=$2,lease_token=NULL,lease_until=NULL,updated_at=now()
    WHERE lease_token=$1 AND NOT paused AND lease_until>clock_timestamp()`,
      [token, status],
    );
  }
  try {
    const existing = (
      await pool.query("SELECT id,spec FROM markets WHERE state='OPEN'")
    ).rows[0];
    if (existing && existing.id !== id) return await finish("rejected");
    let spec = existing ? launchSchema.parse(existing.spec) : undefined;
    if (!spec) {
      const s = job.source
        ? checkSource(job.source, Date.now())
        : await discover();
      const closeAt = new Date(
        job.close_at ?? (Math.floor(Date.now() / 60000) + 9) * 60000,
      ).toISOString();
      if (!job.source)
        await transaction(pool, async (c) => {
          await fence(c);
          await c.query(
            "UPDATE episode_job SET source=$1,source_hash=$2,close_at=$3 WHERE singleton",
            [s, s.hash, closeAt],
          );
        });
      const answers = job.decisions;
      for (const role of roles) {
        if (answers[role]) continue;
        for (let attempt = 0; attempt < 2; attempt++) {
          checkSource(s, Date.now());
          if (Date.now() >= Date.parse(closeAt)) throw Error("Expired");
          const usage = await transaction(pool, async (c) => {
            const calls = await fence(c);
            const counts = (
              await c.query(`SELECT count(*)::int AS day,count(*) FILTER(WHERE started_at>now()-interval '1 hour')::int AS hour
            FROM model_usage WHERE started_at>now()-interval '24 hours'`)
            ).rows[0];
            if (!budgetOK(counts.hour, counts.day, calls[role] ?? 0, config))
              throw Error("Call limit");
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
            result = await modelDecision(role, s, closeAt, answers, config);
          } catch {
            if (attempt) throw Error("Provider failed");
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
            if (rejected) {
              await c.query(
                "UPDATE episode_job SET status='rejected',lease_token=NULL,lease_until=NULL WHERE singleton",
              );
            } else await publish(c, role, id);
          });
          if (rejected) return;
          break;
        }
      }
      spec = assemble(id, s, closeAt, answers, Date.now());
      const hash = spec.episode!.ruleHash;
      await launch(pool, spec, async (c) => {
        await fence(c);
        await c.query("UPDATE episode_job SET rule_hash=$1 WHERE singleton", [
          hash,
        ]);
      });
    }
    if (!spec.episode || spec.fixture) throw Error("Invalid episode");
    for (const name of ["Bull", "Bear"] as const) {
      const order = agentOrder(id, spec.episode[name]);
      if (order && Date.now() < Date.parse(spec.closeAt)) {
        const actor = seeds.find((seed) => seed.name === name)!.id;
        await new PgExchange(pool).buy(actor, id, order, async (c) => {
          await fence(c);
        });
      }
    }
    await finish("complete");
  } catch {
    await finish("failed");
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

export function start(pool: Pool) {
  const state = globalThis as typeof globalThis & {
    episodeTimer?: ReturnType<typeof setInterval>;
  };
  if (state.episodeTimer) return;
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      // Recover and close overdue markets before any new episode trading.
      await runSettlement(pool);
      if (process.env.AGENT_RUNTIME_ENABLED === "true") {
        const row = (
          await pool.query("SELECT status FROM episode_job WHERE singleton")
        ).rows[0];
        if (row && ["pending", "running"].includes(row.status)) {
          await runEpisode(pool);
        }
      }
      if (process.env.NEWTV_BROADCAST_ENABLED === "true") {
        await runBroadcast(pool);
      }
      const status = (
        await pool.query(
          `SELECT
            (SELECT status FROM episode_job WHERE singleton) AS episode_status,
            EXISTS(SELECT 1 FROM settlement_jobs WHERE phase IN ('close','verify')) AS settlement_pending,
            EXISTS(SELECT 1 FROM broadcast_deliveries WHERE status='pending' OR (status='failed' AND attempts<3)) AS broadcast_pending`,
        )
      ).rows[0];
      const episodeDone =
        process.env.AGENT_RUNTIME_ENABLED !== "true" ||
        ["complete", "failed", "rejected"].includes(status?.episode_status);
      const broadcastIdle =
        process.env.NEWTV_BROADCAST_ENABLED !== "true" ||
        !status?.broadcast_pending;
      if (episodeDone && !status?.settlement_pending && broadcastIdle) {
        if (process.env.NEWTV_BROADCAST_ENABLED !== "true") {
          clearInterval(state.episodeTimer);
          state.episodeTimer = undefined;
        }
      }
    } catch {
      console.warn("Episode worker unavailable");
    } finally {
      busy = false;
    }
  }
  state.episodeTimer = setInterval(tick, 15000);
  state.episodeTimer.unref();
  void tick();
}

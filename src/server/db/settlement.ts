import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  launchSchema,
  resolutionSchema,
  type CancelPolicy,
  type Resolution,
  type ResolutionOutcome,
} from "../../shared/market";
import {
  Rejected,
  computePayoutTicks,
  settlementEvent,
} from "../exchange";
import {
  buildCancellationResolution,
  revalidateRule,
  verifyLiveObservation,
} from "../settlement/verify";
import { transaction } from "./connection";

export const claimSettlementSQL = `UPDATE settlement_jobs
 SET lease_token=$1,
     lease_until=clock_timestamp()+interval '60 seconds',
     attempts=attempts+1,
     updated_at=now()
 WHERE market_id=(
   SELECT s.market_id FROM settlement_jobs s
   WHERE s.phase IN ('close','verify')
     AND s.run_after<=clock_timestamp()
     AND (s.lease_until IS NULL OR s.lease_until<clock_timestamp())
     AND NOT EXISTS(SELECT 1 FROM episode_job WHERE singleton AND paused)
   ORDER BY s.run_after ASC
   FOR UPDATE SKIP LOCKED
   LIMIT 1
 )
 RETURNING *`;

async function appendSettlementEvent(
  c: PoolClient,
  marketId: string,
  type: "MARKET_CLOSED" | "RESOLUTION_PENDING" | "MARKET_RESOLVED",
  detail?: { outcome: ResolutionOutcome; testResult: boolean },
) {
  const { rows } = await c.query(
    "UPDATE event_cursor_lock SET cursor_id=cursor_id+1 WHERE singleton RETURNING cursor_id::text",
  );
  const event = settlementEvent(rows[0].cursor_id, marketId, type, detail);
  await c.query("INSERT INTO events(id,public_payload) VALUES($1,$2)", [
    event.id,
    event,
  ]);
}

function parseResolutionRow(row: {
  outcome: string;
  verifier_type: string;
  verified_at: Date | string;
  rule_hash: string;
  evidence_json: unknown;
}): Resolution {
  return resolutionSchema.parse({
    outcome: row.outcome,
    verifierType: row.verifier_type,
    verifiedAt:
      row.verified_at instanceof Date
        ? row.verified_at.toISOString()
        : String(row.verified_at),
    ruleHash: row.rule_hash,
    evidence: row.evidence_json,
  });
}

async function releaseOffersAndCloseLocked(
  c: PoolClient,
  marketId: string,
  spec: ReturnType<typeof launchSchema.parse>,
) {
  await c.query(
    `SELECT participant_id,outcome,available_qty,reserved_qty
     FROM positions WHERE market_id=$1 ORDER BY participant_id,outcome FOR UPDATE`,
    [marketId],
  );
  const openRows = (
    await c.query(
      `SELECT id,participant_id,side,outcome,remaining_qty,reserved_ticks::text AS reserved_ticks,status
       FROM orders
       WHERE market_id=$1 AND status IN ('OPEN','PARTIAL')
       ORDER BY id FOR UPDATE`,
      [marketId],
    )
  ).rows;

  // Refund all reserved paper credits on outstanding BUY limit orders before settlement.
  const refundsByActor = new Map<string, bigint>();
  for (const o of openRows) {
    if (o.side === "BUY") {
      const r = BigInt(o.reserved_ticks ?? "0");
      if (r > BigInt(0)) {
        refundsByActor.set(
          o.participant_id,
          (refundsByActor.get(o.participant_id) ?? BigInt(0)) + r,
        );
      }
    }
  }
  const refundActors = Array.from(refundsByActor.keys()).sort();
  if (refundActors.length) {
    await c.query(
      "SELECT participant_id FROM accounts WHERE participant_id=ANY($1::uuid[]) ORDER BY participant_id FOR UPDATE",
      [refundActors],
    );
    for (const actor of refundActors) {
      const amount = refundsByActor.get(actor)!;
      await c.query(
        "UPDATE accounts SET available_ticks=available_ticks+$2,reserved_ticks=reserved_ticks-$2 WHERE participant_id=$1",
        [actor, String(amount)],
      );
      await c.query(
        `INSERT INTO credit_journal(operation_id,account_id,available_delta,reserved_delta,reason,market_operation,vault_delta)
         VALUES($1,$2,$3,$4,'CLOSE_REFUND',$5,0)`,
        [randomUUID(), actor, String(amount), String(-amount), marketId],
      );
    }
  }

  await c.query(
    `UPDATE orders SET remaining_qty=0,reserved_ticks=0,status='CANCELLED'
     WHERE market_id=$1 AND status IN ('OPEN','PARTIAL')`,
    [marketId],
  );
  await c.query(
    `UPDATE positions SET available_qty=available_qty+reserved_qty,reserved_qty=0
     WHERE market_id=$1 AND reserved_qty>0`,
    [marketId],
  );
  const left = (
    await c.query(
      `SELECT
        (SELECT count(*)::int FROM orders WHERE market_id=$1 AND (remaining_qty>0 OR reserved_ticks>0)) AS open_orders,
        (SELECT coalesce(sum(reserved_qty),0)::int FROM positions WHERE market_id=$1) AS reserved`,
      [marketId],
    )
  ).rows[0];
  if (left.open_orders !== 0 || left.reserved !== 0) {
    throw Error("Residual reserves after close");
  }
  await c.query(
    "UPDATE markets SET state='CLOSED',closed_at=clock_timestamp() WHERE id=$1",
    [marketId],
  );
  await c.query(
    "UPDATE agents SET enabled=true,public_status='idle',last_action_at=clock_timestamp() WHERE role='Maker'",
  );
  await c.query(
    "UPDATE agents SET enabled=true,public_status='verifying',last_action_at=clock_timestamp() WHERE role='Oracle'",
  );
  const obsCompleteAt = spec.episode
    ? new Date(
        Date.parse(spec.episode.rule.observationTime) +
          spec.episode.rule.windowSeconds * 1000,
      )
    : new Date(Date.parse(spec.closeAt) + 60000);
  await c.query(
    `UPDATE settlement_jobs
     SET phase='verify',run_after=$2,lease_token=NULL,lease_until=NULL,attempts=0,last_error=NULL,updated_at=now()
     WHERE market_id=$1`,
    [marketId, obsCompleteAt],
  );
  return obsCompleteAt;
}

export async function closeMarket(
  pool: Pool,
  marketId: string,
  options: {
    authorize?: (c: PoolClient) => Promise<void>;
    force?: boolean;
  } = {},
): Promise<{ closed: boolean; nextRunAt: Date | null }> {
  return transaction(pool, async (c) => {
    await options.authorize?.(c);
    const m = (
      await c.query(
        `SELECT id,maker,spec,state,close_at,(clock_timestamp()>=close_at) AS expired
         FROM markets WHERE id=$1 FOR UPDATE`,
        [marketId],
      )
    ).rows[0];
    if (!m) throw new Rejected("UNKNOWN_MARKET");
    const spec = launchSchema.parse(m.spec);
    if (m.state !== "OPEN") {
      if (m.state === "CLOSED") {
        const obsCompleteAt = spec.episode
          ? new Date(
              Date.parse(spec.episode.rule.observationTime) +
                spec.episode.rule.windowSeconds * 1000,
            )
          : new Date(Date.parse(spec.closeAt) + 60000);
        await c.query(
          `UPDATE settlement_jobs
           SET phase='verify',run_after=LEAST(run_after,$2),lease_token=NULL,lease_until=NULL,updated_at=now()
           WHERE market_id=$1 AND phase='close'`,
          [marketId, obsCompleteAt],
        );
        return { closed: false, nextRunAt: obsCompleteAt };
      }
      await c.query(
        `UPDATE settlement_jobs
         SET phase=CASE WHEN $2='RESOLVED' THEN 'settled' WHEN $2='CANCELLED' THEN 'cancelled' ELSE 'disputed' END,
             lease_token=NULL,lease_until=NULL,updated_at=now()
         WHERE market_id=$1`,
        [marketId, m.state],
      );
      return { closed: false, nextRunAt: null };
    }
    if (!options.force && !m.expired) {
      await c.query(
        `UPDATE settlement_jobs SET run_after=$2,lease_token=NULL,lease_until=NULL,updated_at=now()
         WHERE market_id=$1`,
        [marketId, m.close_at],
      );
      return { closed: false, nextRunAt: new Date(m.close_at) };
    }
    const obsCompleteAt = await releaseOffersAndCloseLocked(c, marketId, spec);
    await appendSettlementEvent(c, marketId, "MARKET_CLOSED");
    await appendSettlementEvent(c, marketId, "RESOLUTION_PENDING");
    return { closed: true, nextRunAt: obsCompleteAt };
  });
}

async function applyFinalSettlementLocked(
  c: PoolClient,
  marketId: string,
  res: Resolution,
  emittedClose: boolean,
) {
  if (res.outcome === "DISPUTED") {
    await c.query(
      `INSERT INTO resolutions(market_id,outcome,evidence_json,verified_at,rule_hash,verifier_type)
       VALUES($1,'DISPUTED',$2,$3,$4,$5)`,
      [marketId, res.evidence, res.verifiedAt, res.ruleHash, res.verifierType],
    );
    await c.query(
      "UPDATE markets SET state='DISPUTED',outcome='DISPUTED',settled_at=clock_timestamp() WHERE id=$1",
      [marketId],
    );
    await c.query(
      "UPDATE agents SET enabled=true,public_status='idle',last_action_at=clock_timestamp() WHERE role='Oracle'",
    );
    await c.query(
      "UPDATE agents SET enabled=true,public_status='narrating',last_action_at=clock_timestamp() WHERE role='Echo'",
    );
    await c.query(
      `UPDATE settlement_jobs
       SET phase='disputed',lease_token=NULL,lease_until=NULL,last_error=NULL,updated_at=now()
       WHERE market_id=$1`,
      [marketId],
    );
    if (emittedClose) await appendSettlementEvent(c, marketId, "MARKET_CLOSED");
    await appendSettlementEvent(c, marketId, "MARKET_RESOLVED", {
      outcome: "DISPUTED",
      testResult: res.evidence.testResult,
    });
    return res;
  }

  const vault = (
    await c.query(
      "SELECT collateral_ticks,yes_supply,no_supply FROM market_vaults WHERE market_id=$1 FOR UPDATE",
      [marketId],
    )
  ).rows[0];
  if (!vault) throw Error("Missing market vault");

  const openOrders = (
    await c.query(
      "SELECT count(*)::int AS n FROM orders WHERE market_id=$1 AND remaining_qty>0",
      [marketId],
    )
  ).rows[0].n;
  if (openOrders !== 0) throw Error("Open offers remain before settlement");

  const holderIds = (
    await c.query(
      `SELECT participant_id FROM accounts
       WHERE participant_id IN (SELECT DISTINCT participant_id FROM positions WHERE market_id=$1)
       ORDER BY participant_id FOR UPDATE`,
      [marketId],
    )
  ).rows.map((r) => r.participant_id as string);

  const posRows = (
    await c.query(
      `SELECT participant_id,outcome,available_qty,reserved_qty,cost_ticks::text AS cost_ticks
       FROM positions WHERE market_id=$1 ORDER BY participant_id,outcome FOR UPDATE`,
      [marketId],
    )
  ).rows;

  const byActor = new Map<
    string,
    { YES: number; NO: number; cost: bigint }
  >();
  let totalYes = 0;
  let totalNo = 0;
  for (const r of posRows) {
    if (r.reserved_qty !== 0) throw Error("Residual reserved shares");
    const entry = byActor.get(r.participant_id) ?? {
      YES: 0,
      NO: 0,
      cost: BigInt(0),
    };
    if (r.outcome === "YES") {
      entry.YES += r.available_qty;
      totalYes += r.available_qty;
    } else {
      entry.NO += r.available_qty;
      totalNo += r.available_qty;
    }
    entry.cost += BigInt(r.cost_ticks);
    byActor.set(r.participant_id, entry);
  }
  const collateral = BigInt(vault.collateral_ticks);
  if (
    totalYes !== vault.yes_supply ||
    totalNo !== vault.no_supply ||
    collateral !== BigInt(vault.yes_supply) * BigInt(100)
  ) {
    throw Error("Vault and supply mismatch");
  }

  let totalPayout = BigInt(0);
  const settlements: {
    actor: string;
    YES: number;
    NO: number;
    cost: bigint;
    payout: bigint;
  }[] = [];
  for (const actor of holderIds) {
    const h = byActor.get(actor);
    if (!h || (h.YES === 0 && h.NO === 0)) continue;
    const payout = computePayoutTicks(res.outcome, h.YES, h.NO);
    totalPayout += payout;
    settlements.push({ actor, ...h, payout });
  }
  if (totalPayout !== collateral) {
    throw Error("Payout does not conserve collateral");
  }

  const settlementOp = randomUUID();
  const reason = res.outcome === "CANCELLED" ? "CANCELLATION" : "SETTLEMENT";
  for (const item of settlements) {
    const opId = randomUUID();
    await c.query(
      "UPDATE accounts SET available_ticks=available_ticks+$2 WHERE participant_id=$1",
      [item.actor, String(item.payout)],
    );
    await c.query(
      `INSERT INTO credit_journal(operation_id,account_id,available_delta,reason,market_operation,vault_delta)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [
        opId,
        item.actor,
        String(item.payout),
        reason,
        settlementOp,
        String(-item.payout),
      ],
    );
    await c.query(
      `INSERT INTO redemptions(market_id,participant_id,operation_id,outcome,yes_burned,no_burned,cost_ticks,payout_ticks,settled_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        marketId,
        item.actor,
        opId,
        res.outcome,
        item.YES,
        item.NO,
        String(item.cost),
        String(item.payout),
        res.verifiedAt,
      ],
    );
  }

  await c.query(
    "UPDATE positions SET available_qty=0,reserved_qty=0 WHERE market_id=$1",
    [marketId],
  );
  await c.query(
    "UPDATE market_vaults SET collateral_ticks=0,yes_supply=0,no_supply=0 WHERE market_id=$1",
    [marketId],
  );
  await c.query(
    `INSERT INTO resolutions(market_id,outcome,evidence_json,verified_at,rule_hash,verifier_type)
     VALUES($1,$2,$3,$4,$5,$6)`,
    [
      marketId,
      res.outcome,
      res.evidence,
      res.verifiedAt,
      res.ruleHash,
      res.verifierType,
    ],
  );
  const nextState = res.outcome === "CANCELLED" ? "CANCELLED" : "RESOLVED";
  const nextPhase = res.outcome === "CANCELLED" ? "cancelled" : "settled";
  await c.query(
    "UPDATE markets SET state=$2,outcome=$3,settled_at=clock_timestamp() WHERE id=$1",
    [marketId, nextState, res.outcome],
  );
  await c.query(
    "UPDATE agents SET enabled=true,public_status='idle',last_action_at=clock_timestamp() WHERE role IN ('Oracle','Maker')",
  );
  await c.query(
    "UPDATE agents SET enabled=true,public_status='narrating',last_action_at=clock_timestamp() WHERE role='Echo'",
  );
  await c.query(
    `UPDATE settlement_jobs
     SET phase=$2,lease_token=NULL,lease_until=NULL,last_error=NULL,updated_at=now()
     WHERE market_id=$1`,
    [marketId, nextPhase],
  );
  if (emittedClose) await appendSettlementEvent(c, marketId, "MARKET_CLOSED");
  await appendSettlementEvent(c, marketId, "MARKET_RESOLVED", {
    outcome: res.outcome,
    testResult: res.evidence.testResult,
  });
  return res;
}

export async function settleMarket(
  pool: Pool,
  marketId: string,
  input: Resolution,
  authorize?: (c: PoolClient) => Promise<void>,
): Promise<Resolution> {
  const res = resolutionSchema.parse(input);
  return transaction(pool, async (c) => {
    await authorize?.(c);
    const m = (
      await c.query(
        "SELECT id,maker,spec,state,outcome FROM markets WHERE id=$1 FOR UPDATE",
        [marketId],
      )
    ).rows[0];
    if (!m) throw new Rejected("UNKNOWN_MARKET");
    if (m.state === "RESOLVED" || m.state === "CANCELLED") {
      const existing = (
        await c.query(
          `SELECT outcome,evidence_json,verified_at,rule_hash,verifier_type
           FROM resolutions WHERE market_id=$1 AND outcome IN ('YES','NO','CANCELLED')
           ORDER BY id DESC LIMIT 1`,
          [marketId],
        )
      ).rows[0];
      if (existing && existing.outcome === res.outcome) {
        return parseResolutionRow(existing);
      }
      throw new Rejected("ALREADY_SETTLED");
    }
    if (m.state === "DISPUTED" && res.outcome !== "CANCELLED") {
      if (res.outcome === "DISPUTED") {
        const existing = (
          await c.query(
            `SELECT outcome,evidence_json,verified_at,rule_hash,verifier_type
             FROM resolutions WHERE market_id=$1 AND outcome='DISPUTED'
             ORDER BY id DESC LIMIT 1`,
            [marketId],
          )
        ).rows[0];
        if (existing) return parseResolutionRow(existing);
      }
      throw new Rejected("ALREADY_DISPUTED");
    }
    if (m.state === "OPEN") throw new Rejected("NOT_CLOSED");
    const spec = launchSchema.parse(m.spec);
    const checked = revalidateRule(spec);
    if (res.ruleHash !== checked.ruleHash) {
      throw new Rejected("RULE_HASH_MISMATCH");
    }
    if (!checked.ok && (res.outcome === "YES" || res.outcome === "NO")) {
      throw new Rejected("INVALID_RULE");
    }
    return applyFinalSettlementLocked(c, marketId, res, false);
  });
}

export async function cancelMarket(
  pool: Pool,
  marketId: string,
  policyReason: CancelPolicy,
): Promise<Resolution> {
  return transaction(pool, async (c) => {
    const m = (
      await c.query(
        "SELECT id,maker,spec,state,outcome FROM markets WHERE id=$1 FOR UPDATE",
        [marketId],
      )
    ).rows[0];
    if (!m) throw new Rejected("UNKNOWN_MARKET");
    if (m.state === "RESOLVED") throw new Rejected("ALREADY_SETTLED");
    if (m.state === "CANCELLED") {
      const existing = (
        await c.query(
          `SELECT outcome,evidence_json,verified_at,rule_hash,verifier_type
           FROM resolutions WHERE market_id=$1 AND outcome='CANCELLED'
           ORDER BY id DESC LIMIT 1`,
          [marketId],
        )
      ).rows[0];
      if (existing) return parseResolutionRow(existing);
      throw new Rejected("ALREADY_SETTLED");
    }
    const spec = launchSchema.parse(m.spec);
    let emittedClose = false;
    if (m.state === "OPEN") {
      await releaseOffersAndCloseLocked(c, marketId, spec);
      emittedClose = true;
    }
    const res = buildCancellationResolution(spec, policyReason, Date.now());
    return applyFinalSettlementLocked(c, marketId, res, emittedClose);
  });
}

export async function runSettlement(
  pool: Pool,
  options: {
    fetcher?: (url: string) => Promise<unknown>;
    now?: () => number;
    finalAttempt?: boolean;
  } = {},
): Promise<boolean> {
  const token = randomUUID();
  const job = (await pool.query(claimSettlementSQL, [token])).rows[0];
  if (!job) return false;
  const marketId = job.market_id as string;
  const clock = options.now ?? Date.now;

  async function fence(c: PoolClient) {
    const held = await c.query(
      `UPDATE settlement_jobs
       SET lease_until=clock_timestamp()+interval '60 seconds',updated_at=now()
       WHERE market_id=$1 AND lease_token=$2 AND lease_until>clock_timestamp()
         AND NOT EXISTS(SELECT 1 FROM episode_job WHERE singleton AND paused)
       RETURNING phase`,
      [marketId, token],
    );
    if (!held.rowCount) throw Error("Settlement lease expired");
  }

  try {
    if (job.phase === "close") {
      const { closed, nextRunAt } = await closeMarket(pool, marketId, {
        authorize: fence,
      });
      if (closed && nextRunAt && clock() >= nextRunAt.getTime()) {
        await runSettlement(pool, options);
      }
      return true;
    }

    // Fetch market spec outside transaction locks.
    const row = (
      await pool.query("SELECT spec,state FROM markets WHERE id=$1", [marketId])
    ).rows[0];
    if (!row) {
      await pool.query(
        "UPDATE settlement_jobs SET phase='failed',lease_token=NULL,lease_until=NULL,last_error='MISSING_MARKET',updated_at=now() WHERE market_id=$1 AND lease_token=$2",
        [marketId, token],
      );
      return true;
    }
    if (row.state !== "CLOSED") {
      const syncPhase =
        row.state === "OPEN"
          ? "close"
          : row.state === "RESOLVED"
            ? "settled"
            : row.state === "CANCELLED"
              ? "cancelled"
              : "disputed";
      await pool.query(
        "UPDATE settlement_jobs SET phase=$2,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE market_id=$1 AND lease_token=$3",
        [marketId, syncPhase, token],
      );
      return true;
    }
    const spec = launchSchema.parse(row.spec);
    const verification = await verifyLiveObservation(spec, clock(), {
      fetcher: options.fetcher,
      finalAttempt: options.finalAttempt,
    });
    if (verification.status === "PENDING" || verification.status === "WAIT") {
      await pool.query(
        `UPDATE settlement_jobs
         SET run_after=$2,lease_token=NULL,lease_until=NULL,updated_at=now()
         WHERE market_id=$1 AND lease_token=$3`,
        [marketId, new Date(verification.retryAt), token],
      );
      return true;
    }
    await settleMarket(pool, marketId, verification.resolution, fence);
    return true;
  } catch (error) {
    const code =
      error instanceof Rejected
        ? error.message
        : error instanceof Error && error.message === "Settlement lease expired"
          ? "LEASE_EXPIRED"
          : "SETTLEMENT_ERROR";
    await pool
      .query(
        `UPDATE settlement_jobs
         SET lease_token=NULL,lease_until=NULL,last_error=$2,
             run_after=GREATEST(run_after,clock_timestamp()+interval '15 seconds'),
             updated_at=now()
         WHERE market_id=$1 AND lease_token=$3`,
        [marketId, code.slice(0, 64), token],
      )
      .catch(() => {});
    return true;
  }
}

import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  launchSchema,
  buySchema,
  executedOrderSchema,
  marketStateSchema,
  marketStatsSchema,
  receiptSchema,
  redemptionSchema,
  resolutionSchema,
  type Buy,
  type Launch,
  type Position,
} from "../../shared/market";
import {
  Rejected,
  execute,
  quote,
  fingerprint,
  replay,
  fund,
  marketEvent,
  type Exchange,
} from "../exchange";
import { transaction } from "./connection";
import { assemble, verifyLaunch } from "../agents/episode";

async function append(
  c: PoolClient,
  id: string,
  type: "MARKET_OPENED" | "TRADE_EXECUTED",
) {
  const { rows } = await c.query(
    "UPDATE event_cursor_lock SET cursor_id=cursor_id+1 WHERE singleton RETURNING cursor_id::text",
  );
  const e = marketEvent(rows[0].cursor_id, id, type);
  await c.query("INSERT INTO events(id,public_payload) VALUES($1,$2)", [
    e.id,
    e,
  ]);
}
async function post(
  c: PoolClient,
  actor: string,
  delta: bigint,
  op: string,
  split = false,
) {
  const changed = await c.query(
    "UPDATE accounts SET available_ticks=available_ticks+$2 WHERE participant_id=$1",
    [actor, String(delta)],
  );
  if (changed.rowCount !== 1) throw new Rejected("UNKNOWN_ACCOUNT");
  await c.query(
    `INSERT INTO credit_journal(operation_id,account_id,available_delta,reason,market_operation,vault_delta)
    VALUES($1,$2,$3,$4,$5,$6)`,
    [
      randomUUID(),
      actor,
      String(delta),
      split ? "SPLIT" : "TRADE",
      op,
      split ? String(-delta) : "0",
    ],
  );
}
// Internal capability only. The HTTP runtime exposes Exchange, never this launch function.
export async function launch(pool: Pool, input: Launch, authorize?:(c:PoolClient)=>Promise<void>) {
  const spec = launchSchema.parse(input);
  return transaction(pool, async (c) => {
    if(!spec.fixture && !authorize)throw new Rejected("REVIEW_REQUIRED");
    await authorize?.(c);
    await c.query("SELECT pg_advisory_xact_lock(730222)");
    const prior = await c.query(
      "SELECT id,spec FROM markets WHERE id=$1 OR state='OPEN' FOR UPDATE",
      [spec.id],
    );
    if (prior.rows.length) {
      if (
        prior.rows[0].id === spec.id &&
        fingerprint(launchSchema.parse(prior.rows[0].spec)) ===
          fingerprint(spec)
      )
        return;
      throw new Rejected("MARKET_CONFLICT");
    }
    if(!spec.fixture){
      const job=(await c.query(`SELECT source, decisions, close_at FROM episode_job
        WHERE market_id=$1 AND rule_hash=$2 AND NOT paused AND status='running'
        AND lease_until>clock_timestamp() FOR UPDATE`,[spec.id,spec.episode?.ruleHash])).rows[0];
      if(!job)throw new Rejected("REVIEW_REQUIRED");
      const approved=assemble(spec.id,job.source,job.close_at.toISOString(),job.decisions,Date.now());
      if(fingerprint(launchSchema.parse(approved))!==fingerprint(spec))throw new Rejected("REVIEW_MISMATCH");
      verifyLaunch(spec,Date.now());
    }
    const maker = (
      await c.query(`SELECT a.participant_id AS id,available_ticks FROM accounts a JOIN agents USING(participant_id)
      WHERE role='Maker' FOR UPDATE OF a`)
    ).rows[0];
    if (!maker) throw new Rejected("MISSING_MAKER");
    const { collateral } = fund(
      spec,
      BigInt(maker.available_ticks),
      Date.now(),
    );
    await c.query(
      "INSERT INTO markets(id,maker,spec,close_at) VALUES($1,$2,$3,$4)",
      [spec.id, maker.id, spec, spec.closeAt],
    );
    await post(c, maker.id, -collateral, spec.id, true);
    await c.query("INSERT INTO market_vaults VALUES($1,$2,$3,$3)", [
      spec.id,
      String(collateral),
      spec.pairs,
    ]);
    for (const outcome of ["NO", "YES"]) {
      await c.query(
        "INSERT INTO positions(market_id,participant_id,outcome,available_qty,reserved_qty) VALUES($1,$2,$3,0,$4)",
        [spec.id, maker.id, outcome, spec.pairs],
      );
      await c.query(
        `INSERT INTO orders(id,market_id,participant_id,side,outcome,limit_tick,original_qty,remaining_qty,status)
       VALUES($1,$2,$3,'SELL',$4,$5,$6,$6,'OPEN')`,
        [
          randomUUID(),
          spec.id,
          maker.id,
          outcome,
          outcome === "YES" ? spec.yes : spec.no,
          spec.pairs,
        ],
      );
    }
    await c.query(
      "INSERT INTO settlement_jobs(market_id,dedupe_key,phase,run_after) VALUES($1,$2,'close',$3)",
      [spec.id, "settle:" + spec.id, spec.closeAt],
    );
    await append(c, spec.id, "MARKET_OPENED");
  });
}

export class PgExchange implements Exchange {
  constructor(private pool: Pool) {}
  async market(id?: string) {
    const header = id
      ? await this.pool.query(
          "SELECT id,maker,spec,state FROM markets WHERE id=$1",
          [id],
        )
      : await this.pool.query(
          `SELECT id,maker,spec,state FROM markets
           ORDER BY (state='OPEN') DESC, close_at DESC LIMIT 1`,
        );
    if (!header.rows.length) return null;
    const m = header.rows[0];
    const spec = launchSchema.parse(m.spec);
    const state = marketStateSchema.parse(m.state);
    const left = { YES: 0, NO: 0 };
    if (state === "OPEN") {
      const offers = await this.pool.query(
        `SELECT outcome,remaining_qty,limit_tick FROM orders
         WHERE market_id=$1 AND side='SELL' AND participant_id=$2 AND status IN ('OPEN','PARTIAL')`,
        [m.id, m.maker],
      );
      for (const r of offers.rows) {
        if (r.limit_tick !== (r.outcome === "YES" ? spec.yes : spec.no))
          throw Error("Offer mismatch");
        left[r.outcome as "YES" | "NO"] = r.remaining_qty;
      }
    }
    const resRow = (
      await this.pool.query(
        `SELECT outcome,evidence_json,verified_at,rule_hash,verifier_type
         FROM resolutions WHERE market_id=$1 ORDER BY id DESC LIMIT 1`,
        [m.id],
      )
    ).rows[0];
    const resolution = resRow
      ? resolutionSchema.parse({
          outcome: resRow.outcome,
          verifierType: resRow.verifier_type,
          verifiedAt:
            resRow.verified_at instanceof Date
              ? resRow.verified_at.toISOString()
              : String(resRow.verified_at),
          ruleHash: resRow.rule_hash,
          evidence: resRow.evidence_json,
        })
      : null;
    const statsRow = (
      await this.pool.query(
        `SELECT
          count(DISTINCT o.participant_id)::int AS participants,
          count(t.buy_order_id)::int AS trades,
          coalesce(sum(t.qty), 0)::int AS "volumeShares",
          coalesce(sum(t.qty::bigint * t.price_tick::bigint), 0)::text AS "volumeTicks"
         FROM trades t
         JOIN orders o ON o.id=t.buy_order_id
         WHERE o.market_id=$1`,
        [m.id],
      )
    ).rows[0];
    const stats = marketStatsSchema.parse({
      participants: statsRow?.participants ?? 0,
      trades: statsRow?.trades ?? 0,
      volumeShares: statsRow?.volumeShares ?? 0,
      volumeTicks: statsRow?.volumeTicks ?? "0",
    });
    return quote(spec, left, Date.now(), state, resolution, stats);
  }
  async position(actor: string, id: string): Promise<Position> {
    const { rows } = await this.pool.query(
      "SELECT outcome,available_qty FROM positions WHERE market_id=$1 AND participant_id=$2",
      [id, actor],
    );
    const result: Position = { YES: 0, NO: 0, redemption: null, orders: [] };
    for (const r of rows) result[r.outcome as "YES" | "NO"] = r.available_qty;
    const redRow = (
      await this.pool.query(
        `SELECT outcome,payout_ticks::text AS "payoutTicks",yes_burned AS "yesBurned",
         no_burned AS "noBurned",cost_ticks::text AS "costTicks",settled_at AS "settledAt"
         FROM redemptions WHERE market_id=$1 AND participant_id=$2`,
        [id, actor],
      )
    ).rows[0];
    if (redRow) {
      result.redemption = redemptionSchema.parse({
        outcome: redRow.outcome,
        payoutTicks: redRow.payoutTicks,
        yesBurned: redRow.yesBurned,
        noBurned: redRow.noBurned,
        costTicks: redRow.costTicks,
        settledAt:
          redRow.settledAt instanceof Date
            ? redRow.settledAt.toISOString()
            : String(redRow.settledAt),
      });
    }
    const orderRows = (
      await this.pool.query(
        `SELECT o.id, o.outcome, t.qty AS quantity, t.price_tick AS "priceTick",
                (t.qty::bigint * t.price_tick::bigint)::text AS "costTicks",
                t.created_at AS "createdAt"
         FROM trades t
         JOIN orders o ON o.id=t.buy_order_id
         WHERE o.market_id=$1 AND o.participant_id=$2
         ORDER BY t.created_at DESC
         LIMIT 25`,
        [id, actor],
      )
    ).rows;
    result.orders = orderRows.map((o) =>
      executedOrderSchema.parse({
        id: o.id,
        outcome: o.outcome,
        quantity: o.quantity,
        priceTick: o.priceTick,
        costTicks: o.costTicks,
        createdAt:
          o.createdAt instanceof Date
            ? o.createdAt.toISOString()
            : String(o.createdAt),
      }),
    );
    return result;
  }
  buy(
    actor: string,
    key: string,
    input: Buy,
    authorize?: (c: PoolClient) => Promise<void>,
  ) {
    const b = buySchema.parse(input),
      hash = fingerprint(b);
    return transaction(this.pool, async (c) => {
      await authorize?.(c);
      const m = (
        await c.query(
          "SELECT maker,spec,state,(clock_timestamp()>=close_at) AS expired FROM markets WHERE id=$1 FOR UPDATE",
          [b.marketId],
        )
      ).rows[0];
      const old = (
        await c.query(
          "SELECT payload_hash,result FROM operations WHERE actor_id=$1 AND request_key=$2",
          [actor, key],
        )
      ).rows[0];
      if (old)
        return replay(
          { hash: old.payload_hash, result: receiptSchema.parse(old.result) },
          hash,
        );
      if (!m || m.state !== "OPEN" || m.expired) throw new Rejected("CLOSED");
      if (actor === m.maker) throw new Rejected("SELF_TRADE");
      const ids = [actor, m.maker];
      const accounts = await c.query(
        "SELECT participant_id,available_ticks FROM accounts WHERE participant_id=ANY($1::uuid[]) ORDER BY participant_id FOR UPDATE",
        [ids],
      );
      if (accounts.rows.length !== 2) throw new Rejected("UNKNOWN_ACCOUNT");
      const buyer = accounts.rows.find((a) => a.participant_id === actor);
      const positions = await c.query(
        `SELECT participant_id,reserved_qty FROM positions WHERE market_id=$1 AND participant_id=ANY($2::uuid[])
        AND outcome=$3 ORDER BY participant_id FOR UPDATE`,
        [b.marketId, ids, b.outcome],
      );
      const maker = positions.rows.find((p) => p.participant_id === m.maker);
      const offer = (
        await c.query(
          "SELECT * FROM orders WHERE market_id=$1 AND outcome=$2 AND side='SELL' FOR UPDATE",
          [b.marketId, b.outcome],
        )
      ).rows[0];
      const spec = launchSchema.parse(m.spec);
      if (
        !offer ||
        offer.participant_id !== m.maker ||
        maker?.reserved_qty !== offer.remaining_qty ||
        offer.limit_tick !== (b.outcome === "YES" ? spec.yes : spec.no) ||
        (offer.remaining_qty && !["OPEN", "PARTIAL"].includes(offer.status))
      )
        throw Error("Inventory mismatch");
      const left = { YES: 0, NO: 0, [b.outcome]: offer.remaining_qty };
      const r = execute(
        spec,
        left,
        BigInt(buyer.available_ticks),
        b,
        Date.now(),
      );
      await c.query(
        `INSERT INTO orders(id,market_id,participant_id,side,outcome,limit_tick,original_qty,remaining_qty,status)
        VALUES($1,$2,$3,'BUY',$4,$5,$6,0,$7)`,
        [
          r.orderId,
          b.marketId,
          actor,
          b.outcome,
          b.limitTick,
          b.quantity,
          r.cancelled ? "CANCELLED" : "FILLED",
        ],
      );
      if (r.filled) {
        await post(c, actor, -BigInt(r.costTicks), r.orderId);
        await post(c, m.maker, BigInt(r.costTicks), r.orderId);
        await c.query(
          "UPDATE positions SET reserved_qty=reserved_qty-$4 WHERE market_id=$1 AND participant_id=$2 AND outcome=$3",
          [b.marketId, m.maker, b.outcome, r.filled],
        );
        await c.query(
          `INSERT INTO positions VALUES($1,$2,$3,$4,0,$5) ON CONFLICT(market_id,participant_id,outcome)
          DO UPDATE SET available_qty=positions.available_qty+excluded.available_qty,cost_ticks=positions.cost_ticks+excluded.cost_ticks`,
          [b.marketId, actor, b.outcome, r.filled, r.costTicks],
        );
        await c.query(
          "UPDATE orders SET remaining_qty=remaining_qty-$2,status=CASE WHEN remaining_qty=$2 THEN 'FILLED' ELSE 'PARTIAL' END WHERE id=$1",
          [offer.id, r.filled],
        );
        await c.query(
          "INSERT INTO trades(buy_order_id,sell_order_id,price_tick,qty) VALUES($1,$2,$3,$4)",
          [r.orderId, offer.id, r.price, r.filled],
        );
      }
      await c.query("INSERT INTO operations VALUES($1,$2,$3,$4)", [
        actor,
        key,
        hash,
        r,
      ]);
      if (r.filled) await append(c, b.marketId, "TRADE_EXECUTED");
      return r;
    });
  }
}

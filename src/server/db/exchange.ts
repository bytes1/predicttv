import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  buySchema,
  cancelReceiptSchema,
  executedOrderSchema,
  launchSchema,
  marketStateSchema,
  marketStatsSchema,
  openOrderSchema,
  orderSchema,
  publicTradeSchema,
  receiptSchema,
  redemptionSchema,
  resolutionSchema,
  type Buy,
  type CancelReceipt,
  type Launch,
  type OrderInput,
  type Position,
  type Receipt,
} from "../../shared/market";
import {
  Rejected,
  buildOrderBook,
  computePositionPnl,
  fingerprint,
  fund,
  marketEvent,
  quote,
  replay,
  sentimentEvent,
  type BookOrderRow,
  type Exchange,
} from "../exchange";
import { transaction } from "./connection";
import { assemble, verifyLaunch } from "../agents/episode";

async function append(
  c: PoolClient,
  id: string,
  type: "MARKET_OPENED" | "ORDER_PLACED" | "ORDER_CANCELLED" | "TRADE_EXECUTED",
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

async function appendSentiment(
  c: PoolClient,
  marketId: string,
  outcome: "YES" | "NO",
  prevTick: number,
  nextTick: number,
) {
  const { rows } = await c.query(
    "UPDATE event_cursor_lock SET cursor_id=cursor_id+1 WHERE singleton RETURNING cursor_id::text",
  );
  const e = sentimentEvent(rows[0].cursor_id, marketId, outcome, prevTick, nextTick);
  await c.query("INSERT INTO events(id,public_payload) VALUES($1,$2)", [
    e.id,
    e,
  ]);
}

async function postJournal(
  c: PoolClient,
  actor: string,
  availDelta: bigint,
  reservedDelta: bigint,
  op: string,
  reason: string,
  vaultDelta: bigint = BigInt(0),
) {
  const changed = await c.query(
    `UPDATE accounts
     SET available_ticks=available_ticks+$2, reserved_ticks=reserved_ticks+$3
     WHERE participant_id=$1`,
    [actor, String(availDelta), String(reservedDelta)],
  );
  if (changed.rowCount !== 1) throw new Rejected("UNKNOWN_ACCOUNT");
  await c.query(
    `INSERT INTO credit_journal(operation_id,account_id,available_delta,reserved_delta,reason,market_operation,vault_delta)
     VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [
      randomUUID(),
      actor,
      String(availDelta),
      String(reservedDelta),
      reason,
      op,
      String(vaultDelta),
    ],
  );
}

// Internal capability only. The HTTP runtime exposes Exchange, never this launch function.
export async function launch(
  pool: Pool,
  input: Launch,
  authorize?: (c: PoolClient) => Promise<void>,
) {
  const spec = launchSchema.parse(input);
  return transaction(pool, async (c) => {
    if (!spec.fixture && !authorize) throw new Rejected("REVIEW_REQUIRED");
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
    if (!spec.fixture) {
      const job = (
        await c.query(
          `SELECT source, decisions, close_at FROM episode_job
        WHERE market_id=$1 AND rule_hash=$2 AND NOT paused AND status='running'
        AND lease_until>clock_timestamp() FOR UPDATE`,
          [spec.id, spec.episode?.ruleHash],
        )
      ).rows[0];
      if (!job) throw new Rejected("REVIEW_REQUIRED");
      const approved = assemble(
        spec.id,
        job.source,
        job.close_at.toISOString(),
        job.decisions,
        Date.now(),
      );
      if (fingerprint(launchSchema.parse(approved)) !== fingerprint(spec))
        throw new Rejected("REVIEW_MISMATCH");
      verifyLaunch(spec, Date.now());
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
    await postJournal(
      c,
      maker.id,
      -collateral,
      BigInt(0),
      spec.id,
      "SPLIT",
      collateral,
    );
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
        `INSERT INTO orders(id,market_id,participant_id,side,outcome,limit_tick,original_qty,remaining_qty,status,tif,reserved_ticks)
       VALUES($1,$2,$3,'SELL',$4,$5,$6,$6,'OPEN','GTC',0)`,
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

async function loadBookAndTrades(
  pool: Pool,
  marketId: string,
  open: boolean,
) {
  const openRows = open
    ? (
        await pool.query(
          `SELECT outcome, side, limit_tick AS "limitTick", remaining_qty AS "remainingQty"
           FROM orders
           WHERE market_id=$1 AND status IN ('OPEN','PARTIAL') AND remaining_qty>0`,
          [marketId],
        )
      ).rows
    : [];
  const tradeRows = (
    await pool.query(
      `SELECT t.id::text AS id, o.outcome, t.price_tick AS "priceTick", t.qty AS quantity, t.created_at AS "createdAt"
       FROM trades t
       JOIN orders o ON o.id=t.buy_order_id
       WHERE o.market_id=$1
       ORDER BY t.created_at DESC, t.id DESC
       LIMIT 20`,
      [marketId],
    )
  ).rows;
  const recentTrades = tradeRows.map((t) =>
    publicTradeSchema.parse({
      id: String(t.id),
      outcome: t.outcome,
      priceTick: t.priceTick,
      quantity: t.quantity,
      createdAt:
        t.createdAt instanceof Date
          ? t.createdAt.toISOString()
          : String(t.createdAt),
    }),
  );
  const lastPrices: { YES: number | null; NO: number | null } = {
    YES: null,
    NO: null,
  };
  for (const t of recentTrades) {
    if (t.outcome === "YES" && lastPrices.YES === null) lastPrices.YES = t.priceTick;
    if (t.outcome === "NO" && lastPrices.NO === null) lastPrices.NO = t.priceTick;
  }
  const book = buildOrderBook(
    openRows as BookOrderRow[],
    open,
    lastPrices,
  );
  return { book, recentTrades };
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
    const open = state === "OPEN" && Date.now() < Date.parse(spec.closeAt);
    const { book, recentTrades } = await loadBookAndTrades(
      this.pool,
      m.id,
      open,
    );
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
          (SELECT count(DISTINCT o.participant_id)::int
           FROM orders o
           WHERE o.market_id=$1 AND o.participant_id<>$2
             AND EXISTS(SELECT 1 FROM trades t WHERE t.buy_order_id=o.id OR t.sell_order_id=o.id)) AS participants,
          count(t.id)::int AS trades,
          coalesce(sum(t.qty), 0)::int AS "volumeShares",
          coalesce(sum(t.qty::bigint * t.price_tick::bigint), 0)::text AS "volumeTicks"
         FROM trades t
         JOIN orders ob ON ob.id=t.buy_order_id
         WHERE ob.market_id=$1`,
        [m.id, m.maker],
      )
    ).rows[0];
    const stats = marketStatsSchema.parse({
      participants: statsRow?.participants ?? 0,
      trades: statsRow?.trades ?? 0,
      volumeShares: statsRow?.volumeShares ?? 0,
      volumeTicks: statsRow?.volumeTicks ?? "0",
    });
    const left = {
      YES: book.YES.bestAsk?.quantity ?? 0,
      NO: book.NO.bestAsk?.quantity ?? 0,
    };
    return quote(
      spec,
      left,
      Date.now(),
      state,
      resolution,
      stats,
      book,
      recentTrades,
    );
  }

  async position(actor: string, id: string): Promise<Position> {
    const mRow = (
      await this.pool.query("SELECT spec,state FROM markets WHERE id=$1", [id])
    ).rows[0];
    if (!mRow) throw new Rejected("UNKNOWN_MARKET");
    const spec = launchSchema.parse(mRow.spec);
    const open =
      mRow.state === "OPEN" && Date.now() < Date.parse(spec.closeAt);
    const { book } = await loadBookAndTrades(this.pool, id, open);

    const { rows } = await this.pool.query(
      `SELECT outcome, available_qty, reserved_qty, cost_ticks::text AS cost_ticks,
              realized_pnl_ticks::text AS realized_pnl_ticks
       FROM positions WHERE market_id=$1 AND participant_id=$2`,
      [id, actor],
    );
    const result: Position = {
      YES: 0,
      NO: 0,
      yesReserved: 0,
      noReserved: 0,
      redemption: null,
      orders: [],
      openOrders: [],
    };
    let totalCost = BigInt(0);
    let totalRealized = BigInt(0);
    for (const r of rows) {
      if (r.outcome === "YES") {
        result.YES = r.available_qty;
        result.yesReserved = r.reserved_qty;
      } else {
        result.NO = r.available_qty;
        result.noReserved = r.reserved_qty;
      }
      totalCost += BigInt(r.cost_ticks);
      totalRealized += BigInt(r.realized_pnl_ticks);
    }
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
      totalRealized +=
        BigInt(redRow.payoutTicks) - BigInt(redRow.costTicks);
    }

    const orderRows = (
      await this.pool.query(
        `SELECT o.id, o.outcome, t.qty AS quantity, t.price_tick AS "priceTick",
                (t.qty::bigint * t.price_tick::bigint)::text AS "costTicks",
                t.created_at AS "createdAt"
         FROM trades t
         JOIN orders o ON (o.id=t.buy_order_id OR o.id=t.sell_order_id)
         WHERE o.market_id=$1 AND o.participant_id=$2
         ORDER BY t.created_at DESC, t.id DESC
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

    const openRows = (
      await this.pool.query(
        `SELECT id, market_id AS "marketId", outcome, side, tif, limit_tick AS "limitTick",
                original_qty AS "originalQty", remaining_qty AS "remainingQty",
                reserved_ticks::text AS "reservedTicks", status, created_at AS "createdAt"
         FROM orders
         WHERE market_id=$1 AND participant_id=$2 AND status IN ('OPEN','PARTIAL') AND remaining_qty>0
         ORDER BY seq DESC`,
        [id, actor],
      )
    ).rows;
    result.openOrders = openRows.map((o) =>
      openOrderSchema.parse({
        ...o,
        createdAt:
          o.createdAt instanceof Date
            ? o.createdAt.toISOString()
            : String(o.createdAt),
      }),
    );

    result.pnl = computePositionPnl(
      result.YES + (result.yesReserved ?? 0),
      result.NO + (result.noReserved ?? 0),
      totalCost,
      totalRealized,
      book,
      open,
    );
    return result;
  }

  buy(
    actor: string,
    key: string,
    input: Buy,
    authorize?: (c: PoolClient) => Promise<void>,
  ) {
    const b = buySchema.parse(input);
    return this.placeOrder(actor, key, b, authorize);
  }

  placeOrder(
    actor: string,
    key: string,
    input: OrderInput,
    authorize?: (c: PoolClient) => Promise<void>,
  ): Promise<Receipt> {
    const b = orderSchema.parse(input);
    const hash = fingerprint(b);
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
      if (old) {
        return replay(
          { hash: old.payload_hash, result: receiptSchema.parse(old.result) },
          hash,
        );
      }
      if (!m || m.state !== "OPEN" || m.expired) throw new Rejected("CLOSED");

      const oppositeSide = b.side === "BUY" ? "SELL" : "BUY";
      const orderBy =
        b.side === "BUY" ? "limit_tick ASC, seq ASC" : "limit_tick DESC, seq ASC";
      const oppositeAll = (
        await c.query(
          `SELECT id, participant_id, limit_tick, remaining_qty, reserved_ticks::text AS reserved_ticks, status
           FROM orders
           WHERE market_id=$1 AND outcome=$2 AND side=$3 AND status IN ('OPEN','PARTIAL') AND remaining_qty>0
           ORDER BY ${orderBy}
           FOR UPDATE`,
          [b.marketId, b.outcome, oppositeSide],
        )
      ).rows;

      const crossing = oppositeAll.filter((o) =>
        b.side === "BUY"
          ? o.limit_tick <= b.limitTick
          : o.limit_tick >= b.limitTick,
      );

      // Strict self-trade prevention.
      if (
        crossing.some((o) => o.participant_id === actor) ||
        (actor === m.maker && b.side === "BUY" && b.tif === "IOC") ||
        (actor === m.maker &&
          b.side === "BUY" &&
          oppositeAll.some((o) => o.participant_id === m.maker && o.limit_tick <= b.limitTick))
      ) {
        throw new Rejected("SELF_TRADE");
      }

      // Lock all involved accounts & positions in deterministic sorted order to avoid deadlocks.
      const participantSet = new Set<string>([actor]);
      for (const o of crossing) participantSet.add(o.participant_id as string);
      const sortedIds = Array.from(participantSet).sort();

      const acctRows = (
        await c.query(
          `SELECT participant_id, available_ticks::text AS available_ticks, reserved_ticks::text AS reserved_ticks
           FROM accounts WHERE participant_id=ANY($1::uuid[]) ORDER BY participant_id FOR UPDATE`,
          [sortedIds],
        )
      ).rows;
      const actorAcct = acctRows.find((a) => a.participant_id === actor);
      if (!actorAcct) throw new Rejected("UNKNOWN_ACCOUNT");

      const posRows = (
        await c.query(
          `SELECT participant_id, available_qty, reserved_qty, cost_ticks::text AS cost_ticks,
                  realized_pnl_ticks::text AS realized_pnl_ticks
           FROM positions
           WHERE market_id=$1 AND outcome=$2 AND participant_id=ANY($3::uuid[])
           ORDER BY participant_id FOR UPDATE`,
          [b.marketId, b.outcome, sortedIds],
        )
      ).rows;
      const posByActor = new Map<
        string,
        {
          available: number;
          reserved: number;
          cost: bigint;
          realized: bigint;
        }
      >();
      for (const p of posRows) {
        posByActor.set(p.participant_id, {
          available: p.available_qty,
          reserved: p.reserved_qty,
          cost: BigInt(p.cost_ticks),
          realized: BigInt(p.realized_pnl_ticks),
        });
      }

      const orderId = randomUUID();

      // Check balance (BUY) or owned inventory (SELL) before mutating state.
      if (b.side === "BUY") {
        const maxCost = BigInt(b.quantity) * BigInt(b.limitTick);
        if (BigInt(actorAcct.available_ticks) < maxCost) {
          await c.query(
            `INSERT INTO orders(id,market_id,participant_id,side,outcome,limit_tick,original_qty,remaining_qty,status,tif,reserved_ticks)
             VALUES($1,$2,$3,$4,$5,$6,$7,0,'CANCELLED',$8,0)`,
            [orderId, b.marketId, actor, b.side, b.outcome, b.limitTick, b.quantity, b.tif],
          );
          const rejectedReceipt: Receipt = {
            orderId,
            outcome: b.outcome,
            side: b.side,
            tif: b.tif,
            filled: 0,
            resting: 0,
            cancelled: b.quantity,
            price: null,
            costTicks: "0",
            reservedTicks: "0",
            reason: "FUNDS",
          };
          await c.query("INSERT INTO operations VALUES($1,$2,$3,$4)", [
            actor,
            key,
            hash,
            rejectedReceipt,
          ]);
          return rejectedReceipt;
        }
      } else {
        const avail = posByActor.get(actor)?.available ?? 0;
        if (avail < b.quantity) {
          await c.query(
            `INSERT INTO orders(id,market_id,participant_id,side,outcome,limit_tick,original_qty,remaining_qty,status,tif,reserved_ticks)
             VALUES($1,$2,$3,$4,$5,$6,$7,0,'CANCELLED',$8,0)`,
            [orderId, b.marketId, actor, b.side, b.outcome, b.limitTick, b.quantity, b.tif],
          );
          const rejectedReceipt: Receipt = {
            orderId,
            outcome: b.outcome,
            side: b.side,
            tif: b.tif,
            filled: 0,
            resting: 0,
            cancelled: b.quantity,
            price: null,
            costTicks: "0",
            reservedTicks: "0",
            reason: "INVENTORY",
          };
          await c.query("INSERT INTO operations VALUES($1,$2,$3,$4)", [
            actor,
            key,
            hash,
            rejectedReceipt,
          ]);
          return rejectedReceipt;
        }
      }

      // Check prior last trade price for real sentiment-shift detection.
      const prevTradeRow = (
        await c.query(
          `SELECT t.price_tick FROM trades t
           JOIN orders o ON o.id=t.buy_order_id
           WHERE o.market_id=$1 AND o.outcome=$2
           ORDER BY t.created_at DESC, t.id DESC LIMIT 1`,
          [b.marketId, b.outcome],
        )
      ).rows[0];
      const priorLastPrice: number | null = prevTradeRow?.price_tick ?? null;

      // Insert incoming order first so trade foreign keys reference it cleanly.
      await c.query(
        `INSERT INTO orders(id,market_id,participant_id,side,outcome,limit_tick,original_qty,remaining_qty,status,tif,reserved_ticks)
         VALUES($1,$2,$3,$4,$5,$6,$7,$7,'OPEN',$8,0)`,
        [orderId, b.marketId, actor, b.side, b.outcome, b.limitTick, b.quantity, b.tif],
      );

      let remaining = b.quantity;
      let totalFilled = 0;
      let totalCost = BigInt(0);
      let lastFillPrice: number | null = null;

      for (const counter of crossing) {
        if (remaining <= 0) break;
        const counterRem = counter.remaining_qty as number;
        const fillQty = Math.min(remaining, counterRem);
        const tradePrice = counter.limit_tick as number;
        const tradeCost = BigInt(fillQty) * BigInt(tradePrice);
        const counterActor = counter.participant_id as string;
        const buyerId = b.side === "BUY" ? actor : counterActor;
        const sellerId = b.side === "SELL" ? actor : counterActor;

        // 1. Transfer paper credits.
        if (b.side === "BUY") {
          await postJournal(c, buyerId, -tradeCost, BigInt(0), orderId, "TRADE");
        } else {
          const releaseReserve = BigInt(fillQty) * BigInt(counter.limit_tick);
          const refund = releaseReserve - tradeCost;
          await postJournal(c, buyerId, refund, -releaseReserve, orderId, "TRADE");
          await c.query(
            "UPDATE orders SET reserved_ticks=reserved_ticks-$2 WHERE id=$1",
            [counter.id, String(releaseReserve)],
          );
        }
        await postJournal(c, sellerId, tradeCost, BigInt(0), orderId, "TRADE");

        // 2. Update resting counterparty order.
        const nextCounterRem = counterRem - fillQty;
        await c.query(
          "UPDATE orders SET remaining_qty=$2, status=$3 WHERE id=$1",
          [counter.id, nextCounterRem, nextCounterRem === 0 ? "FILLED" : "PARTIAL"],
        );

        // 3. Update seller position, proportional cost basis & realized P&L.
        const sPos = posByActor.get(sellerId) ?? {
          available: 0,
          reserved: 0,
          cost: BigInt(0),
          realized: BigInt(0),
        };
        const heldBefore = sPos.available + sPos.reserved;
        const basisRemoved =
          heldBefore > 0
            ? (sPos.cost * BigInt(fillQty)) / BigInt(heldBefore)
            : BigInt(0);
        const realizedDelta =
          sellerId === m.maker ? BigInt(0) : tradeCost - basisRemoved;
        const costDelta = sellerId === m.maker ? BigInt(0) : -basisRemoved;
        if (b.side === "SELL") {
          sPos.available -= fillQty;
        } else {
          sPos.reserved -= fillQty;
        }
        sPos.cost += costDelta;
        sPos.realized += realizedDelta;
        posByActor.set(sellerId, sPos);
        await c.query(
          `UPDATE positions
           SET available_qty=$4, reserved_qty=$5, cost_ticks=$6, realized_pnl_ticks=$7
           WHERE market_id=$1 AND participant_id=$2 AND outcome=$3`,
          [
            b.marketId,
            sellerId,
            b.outcome,
            sPos.available,
            sPos.reserved,
            String(sPos.cost),
            String(sPos.realized),
          ],
        );

        // 4. Update buyer position & cost basis.
        const bPos = posByActor.get(buyerId) ?? {
          available: 0,
          reserved: 0,
          cost: BigInt(0),
          realized: BigInt(0),
        };
        const buyerCostAdd = buyerId === m.maker ? BigInt(0) : tradeCost;
        bPos.available += fillQty;
        bPos.cost += buyerCostAdd;
        posByActor.set(buyerId, bPos);
        await c.query(
          `INSERT INTO positions(market_id,participant_id,outcome,available_qty,reserved_qty,cost_ticks,realized_pnl_ticks)
           VALUES($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT(market_id,participant_id,outcome)
           DO UPDATE SET available_qty=excluded.available_qty,
                         reserved_qty=excluded.reserved_qty,
                         cost_ticks=excluded.cost_ticks,
                         realized_pnl_ticks=excluded.realized_pnl_ticks`,
          [
            b.marketId,
            buyerId,
            b.outcome,
            bPos.available,
            bPos.reserved,
            String(bPos.cost),
            String(bPos.realized),
          ],
        );

        // 5. Insert append-only trade record.
        const buyOrderId = b.side === "BUY" ? orderId : counter.id;
        const sellOrderId = b.side === "SELL" ? orderId : counter.id;
        await c.query(
          "INSERT INTO trades(buy_order_id,sell_order_id,price_tick,qty) VALUES($1,$2,$3,$4)",
          [buyOrderId, sellOrderId, tradePrice, fillQty],
        );

        remaining -= fillQty;
        totalFilled += fillQty;
        totalCost += tradeCost;
        lastFillPrice = tradePrice;
      }

      // 6. Finalize incoming order (rest GTC remainder or cancel IOC remainder).
      let resting = 0;
      let reservedForOrder = BigInt(0);
      let finalStatus: "FILLED" | "PARTIAL" | "OPEN" | "CANCELLED";

      if (remaining === 0) {
        finalStatus = "FILLED";
      } else if (b.tif === "GTC") {
        resting = remaining;
        finalStatus = totalFilled > 0 ? "PARTIAL" : "OPEN";
        if (b.side === "BUY") {
          reservedForOrder = BigInt(remaining) * BigInt(b.limitTick);
          await postJournal(
            c,
            actor,
            -reservedForOrder,
            reservedForOrder,
            orderId,
            "RESERVE",
          );
        } else {
          const sPos = posByActor.get(actor)!;
          sPos.available -= remaining;
          sPos.reserved += remaining;
          posByActor.set(actor, sPos);
          await c.query(
            `UPDATE positions SET available_qty=$4, reserved_qty=$5
             WHERE market_id=$1 AND participant_id=$2 AND outcome=$3`,
            [b.marketId, actor, b.outcome, sPos.available, sPos.reserved],
          );
        }
      } else {
        finalStatus = "CANCELLED";
      }

      await c.query(
        "UPDATE orders SET remaining_qty=$2, reserved_ticks=$3, status=$4 WHERE id=$1",
        [orderId, resting, String(reservedForOrder), finalStatus],
      );

      const cancelled = b.tif === "IOC" ? remaining : 0;
      const reason: Receipt["reason"] =
        totalFilled === b.quantity
          ? "FILLED"
          : totalFilled > 0
            ? "PARTIAL"
            : resting > 0
              ? "RESTING"
              : oppositeAll.length === 0
                ? "EMPTY"
                : "CAP";
      const avgPrice =
        totalFilled > 0
          ? Math.round(Number(totalCost) / totalFilled)
          : null;
      const receipt: Receipt = {
        orderId,
        outcome: b.outcome,
        side: b.side,
        tif: b.tif,
        filled: totalFilled,
        resting,
        cancelled,
        price: avgPrice,
        costTicks: String(totalCost),
        reservedTicks: String(reservedForOrder),
        reason,
      };
      await c.query("INSERT INTO operations VALUES($1,$2,$3,$4)", [
        actor,
        key,
        hash,
        receipt,
      ]);

      if (totalFilled > 0) {
        await append(c, b.marketId, "TRADE_EXECUTED");
        if (
          priorLastPrice !== null &&
          lastFillPrice !== null &&
          Math.abs(lastFillPrice - priorLastPrice) >= 3
        ) {
          await appendSentiment(
            c,
            b.marketId,
            b.outcome,
            priorLastPrice,
            lastFillPrice,
          );
        }
      } else if (resting > 0) {
        await append(c, b.marketId, "ORDER_PLACED");
      }

      return receipt;
    });
  }

  cancelOrder(
    actor: string,
    key: string,
    orderId: string,
    authorize?: (c: PoolClient) => Promise<void>,
  ): Promise<CancelReceipt> {
    const hash = fingerprint({ cancel: orderId });
    return transaction(this.pool, async (c) => {
      await authorize?.(c);
      const old = (
        await c.query(
          "SELECT payload_hash,result FROM operations WHERE actor_id=$1 AND request_key=$2",
          [actor, key],
        )
      ).rows[0];
      if (old) {
        return replay(
          {
            hash: old.payload_hash,
            result: cancelReceiptSchema.parse(old.result),
          },
          hash,
        );
      }

      const ordHead = (
        await c.query(
          "SELECT id, market_id, participant_id FROM orders WHERE id=$1",
          [orderId],
        )
      ).rows[0];
      if (!ordHead || ordHead.participant_id !== actor) {
        throw new Rejected("UNKNOWN_ORDER");
      }

      // Lock market first (same lock hierarchy as placeOrder and closeMarket).
      await c.query("SELECT id FROM markets WHERE id=$1 FOR UPDATE", [
        ordHead.market_id,
      ]);
      const order = (
        await c.query(
          `SELECT id, market_id, participant_id, side, outcome, remaining_qty,
                  reserved_ticks::text AS reserved_ticks, status
           FROM orders WHERE id=$1 FOR UPDATE`,
          [orderId],
        )
      ).rows[0];
      if (!order || order.participant_id !== actor) {
        throw new Rejected("UNKNOWN_ORDER");
      }
      if (order.status === "FILLED") throw new Rejected("ALREADY_FILLED");
      if (order.status === "CANCELLED") {
        const res: CancelReceipt = {
          orderId,
          status: "CANCELLED",
          cancelledQty: 0,
          refundedTicks: "0",
          releasedShares: 0,
        };
        await c.query("INSERT INTO operations VALUES($1,$2,$3,$4)", [
          actor,
          key,
          hash,
          res,
        ]);
        return res;
      }

      const cancelledQty = order.remaining_qty as number;
      let refunded = BigInt(0);
      let releasedShares = 0;

      if (order.side === "BUY") {
        refunded = BigInt(order.reserved_ticks);
        if (refunded > BigInt(0)) {
          await c.query(
            "SELECT participant_id FROM accounts WHERE participant_id=$1 FOR UPDATE",
            [actor],
          );
          await postJournal(
            c,
            actor,
            refunded,
            -refunded,
            orderId,
            "CANCEL_REFUND",
          );
        }
      } else {
        releasedShares = cancelledQty;
        await c.query(
          `UPDATE positions
           SET available_qty=available_qty+$4, reserved_qty=reserved_qty-$4
           WHERE market_id=$1 AND participant_id=$2 AND outcome=$3`,
          [order.market_id, actor, order.outcome, cancelledQty],
        );
      }

      await c.query(
        "UPDATE orders SET remaining_qty=0, reserved_ticks=0, status='CANCELLED' WHERE id=$1",
        [orderId],
      );

      const receipt: CancelReceipt = {
        orderId,
        status: "CANCELLED",
        cancelledQty,
        refundedTicks: String(refunded),
        releasedShares,
      };
      await c.query("INSERT INTO operations VALUES($1,$2,$3,$4)", [
        actor,
        key,
        hash,
        receipt,
      ]);
      await append(c, order.market_id, "ORDER_CANCELLED");
      return receipt;
    });
  }

  async quoteMaker(marketId: string, bidQty = 25): Promise<number> {
    const m = (
      await this.pool.query(
        "SELECT maker, spec, state, (clock_timestamp()>=close_at) AS expired FROM markets WHERE id=$1",
        [marketId],
      )
    ).rows[0];
    if (!m || m.state !== "OPEN" || m.expired) return 0;
    const spec = launchSchema.parse(m.spec);
    const makerId = m.maker as string;
    const acct = (
      await this.pool.query(
        "SELECT available_ticks::text AS avail FROM accounts WHERE participant_id=$1",
        [makerId],
      )
    ).rows[0];
    if (!acct) return 0;
    let placed = 0;
    let avail = BigInt(acct.avail);
    for (const outcome of ["YES", "NO"] as const) {
      const existing = (
        await this.pool.query(
          `SELECT 1 FROM orders
           WHERE market_id=$1 AND participant_id=$2 AND outcome=$3 AND side='BUY' AND status IN ('OPEN','PARTIAL')`,
          [marketId, makerId, outcome],
        )
      ).rows.length;
      if (existing) continue;
      const askPrice = outcome === "YES" ? spec.yes : spec.no;
      const bidPrice = Math.max(1, askPrice - 4);
      const maxAffordable = Number(avail / BigInt(bidPrice * 4));
      const qty = Math.min(bidQty, maxAffordable);
      if (qty <= 0) continue;
      try {
        const res = await this.placeOrder(makerId, randomUUID(), {
          marketId,
          outcome,
          side: "BUY",
          tif: "GTC",
          quantity: qty,
          limitTick: bidPrice,
        });
        if ((res.resting ?? 0) > 0) {
          placed += 1;
          avail -= BigInt(res.reservedTicks ?? "0");
        }
      } catch {
        /* never fail worker tick if Maker bid crosses an aggressive offer */
      }
    }
    return placed;
  }
}

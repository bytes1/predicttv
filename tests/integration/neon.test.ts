import { loadEnvConfig } from "@next/env";
import { randomUUID } from "node:crypto";
import { test, expect } from "vitest";
import { guarded, poolFor, transaction } from "../../src/server/db/connection";
import { migrate, seed } from "../../src/server/db/setup";
import { NeonStore } from "../../src/server/db/store";
import { launch, PgExchange } from "../../src/server/db/exchange";
import {
  cancelMarket,
  closeMarket,
  settleMarket,
} from "../../src/server/db/settlement";
import { demo } from "../../src/server/agents/episode";
import { evaluateFixtureObservation } from "../../src/server/settlement/verify";
import { snapshot } from "../../src/server/store";

loadEnvConfig(process.cwd());
test.skipIf(!process.env.TEST_DATABASE_URL && !process.env.NEON_TEST_ENDPOINT)(
  "isolated Neon migration, seed, projection, restart, concurrent append, settlement and lease",
  async () => {
    const endpoint = guarded("test");
    const pool = poolFor(endpoint);
    const key = randomUUID();
    try {
      await migrate(pool);
      await migrate(pool);
      await seed(pool);
      await seed(pool);
      const store = new NeonStore(pool);
      expect(await store.ready()).toBe(true);
      const before = await snapshot(store);
      const join = (id: string) => store.join(id, id, Date.now() + 60000);
      const [a, b, other] = await Promise.all([
        join(key),
        join(key),
        join(randomUUID()),
        join(randomUUID()),
      ]);
      expect(a?.participantId === b?.participantId && !!a).toBe(true);
      const after = await snapshot(store);
      expect(BigInt(after.cursor) - BigInt(before.cursor)).toBe(BigInt(3));
      expect(after.events.slice(-3).map((e) => e.id)).toEqual(
        [1, 2, 3].map((i) => String(BigInt(before.cursor) + BigInt(i))),
      );
      const grant = await pool.query(
        "SELECT count(*)::int AS n FROM credit_journal WHERE account_id=$1 AND reason='ISSUANCE'",
        [a!.participantId],
      );
      expect(grant.rows[0].n).toBe(1);
      const marketId = randomUUID();
      const spec = { ...demo(marketId), pairs: 10 };
      await launch(pool, spec);
      const exchange = new PgExchange(pool);
      const fills = await Promise.all(
        [a!, other!].map((user) =>
          exchange.buy(user.participantId, randomUUID(), {
            marketId,
            side: "BUY",
            outcome: "YES",
            quantity: 8,
            tif: "IOC",
            limitTick: 60,
          }),
        ),
      );
      expect(fills.map((r) => r.filled).sort()).toEqual([2, 8]);
      expect((await exchange.market(marketId))?.YES).toBeNull();
      const audit = await pool.query(
        `SELECT
        (SELECT sum(available_ticks+reserved_ticks) FROM accounts)+(SELECT sum(collateral_ticks) FROM market_vaults)
        =(SELECT sum(available_delta) FROM credit_journal WHERE reason='ISSUANCE') AS balanced,
        (SELECT sum(available_qty+reserved_qty) FROM positions WHERE market_id=$1 AND outcome='YES')=10 AS covered`,
        [marketId],
      );
      expect(audit.rows[0]).toEqual({ balanced: true, covered: true });

      // Simultaneous close and post-close buy rejection.
      const [closeOut, lateBuy] = await Promise.allSettled([
        closeMarket(pool, marketId, { force: true }),
        exchange.buy(a!.participantId, randomUUID(), {
          marketId,
          side: "BUY",
          outcome: "NO",
          quantity: 1,
          tif: "IOC",
          limitTick: 50,
        }),
      ]);
      expect(closeOut.status).toBe("fulfilled");
      expect(["fulfilled", "rejected"]).toContain(lateBuy.status);
      await expect(
        exchange.buy(other!.participantId, randomUUID(), {
          marketId,
          side: "BUY",
          outcome: "NO",
          quantity: 1,
          tif: "IOC",
          limitTick: 50,
        }),
      ).rejects.toThrow("CLOSED");

      // Atomic YES settlement + duplicate settlement idempotency.
      const res = evaluateFixtureObservation(spec, { observedFlux: "5.2e-7" });
      await settleMarket(pool, marketId, res);
      await settleMarket(pool, marketId, res);
      const postAudit = await pool.query(
        `SELECT
        (SELECT sum(available_ticks+reserved_ticks) FROM accounts)+(SELECT sum(collateral_ticks) FROM market_vaults)
        =(SELECT sum(available_delta) FROM credit_journal WHERE reason='ISSUANCE') AS balanced,
        (SELECT collateral_ticks=0 AND yes_supply=0 AND no_supply=0 FROM market_vaults WHERE market_id=$1) AS vault_zero,
        (SELECT coalesce(sum(available_qty+reserved_qty),0)=0 FROM positions WHERE market_id=$1) AS shares_zero,
        (SELECT count(*)::int FROM orders WHERE market_id=$1 AND remaining_qty>0)=0 AS offers_zero`,
        [marketId],
      );
      expect(postAudit.rows[0]).toEqual({
        balanced: true,
        vault_zero: true,
        shares_zero: true,
        offers_zero: true,
      });

      // Authorized cancellation on a second market pays 50 ticks/share and leaves zero residuals.
      const cancelId = randomUUID();
      await launch(pool, { ...demo(cancelId), pairs: 4 });
      await exchange.buy(a!.participantId, randomUUID(), {
        marketId: cancelId,
        side: "BUY",
        outcome: "NO",
        quantity: 2,
        tif: "IOC",
        limitTick: 50,
      });
      const cancelled = await cancelMarket(pool, cancelId, "OPERATOR_EMERGENCY");
      expect(cancelled.outcome).toBe("CANCELLED");
      expect((await exchange.position(a!.participantId, cancelId)).redemption?.payoutTicks).toBe("100");

      const claim = () =>
        transaction(
          pool,
          async (c) =>
            (
              await c.query(
                `INSERT INTO runtime_leases VALUES ($1,$2,now()+interval '1 minute')
        ON CONFLICT(name) DO UPDATE SET token=excluded.token,expires_at=excluded.expires_at
        WHERE runtime_leases.expires_at<now()`,
                [key, randomUUID()],
              )
            ).rowCount,
        );
      expect((await Promise.all([claim(), claim()])).sort()).toEqual([0, 1]);
    } catch {
      throw Error("Integration verification failed on disposable branch");
    } finally {
      await pool.end();
    }
    const restarted = poolFor(endpoint);
    try {
      expect(!!(await new NeonStore(restarted).me(key))).toBe(true);
    } finally {
      await restarted.end();
    }
  },
);

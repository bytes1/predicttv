import { expect, test, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { Account, PublicEvent } from "../../src/shared/contracts";
import { feed, history } from "../../src/shared/episode";
import { assemble, demo } from "../../src/server/agents/episode";
import { sourceAt } from "../../src/server/agents/source";
import {
  DemoExchange,
  Rejected,
  settlementEvent,
  type MarketEmitType,
} from "../../src/server/exchange";
import {
  compareDecimal,
  fluxWattsToNanoRoundHalfUp,
  parseDecimal,
} from "../../src/server/settlement/decimal";
import {
  OBSERVATION_GRACE_MS,
  buildCancellationResolution,
  evaluateFeeds,
  evaluateFixtureObservation,
  revalidateRule,
  verifyLiveObservation,
} from "../../src/server/settlement/verify";
import { publicEvent } from "../../src/server/store";
import { runSettlement } from "../../src/server/db/settlement";

function makeLiveSpec(baseNow: number, threshold = 520) {
  const minute = Math.floor(baseNow / 60000) * 60000;
  const source = sourceAt(minute - 60000, minute, 18, [480, 501, 520], false);
  const sourceId = source.hash;
  const closeAt = new Date(minute + 5 * 60000).toISOString();
  return assemble(
    randomUUID(),
    source,
    closeAt,
    {
      Scout: { sourceId, select: true },
      Athena: { sourceId, trend: "higher" },
      Forge: { sourceId, threshold },
      Review: { sourceId, reviewer: "Athena", approve: true },
      Bull: { sourceId, probability: 64, reason: "momentum", buy: null },
      Bear: { sourceId, probability: 38, reason: "reversion", buy: null },
    },
    minute,
  );
}

function makeNoaaRow(
  time: string,
  flux: number | string,
  satellite = 18,
  extra: Record<string, unknown> = {},
) {
  return {
    time_tag: time,
    satellite,
    flux,
    energy: "0.1-0.8nm",
    electron_contaminaton: false,
    ...extra,
  };
}

function createFixtureHarness(baseNow = Date.now()) {
  const alice: Account = {
    participantId: randomUUID(),
    availableTicks: "100000",
    reservedTicks: "0",
  };
  const bob: Account = {
    participantId: randomUUID(),
    availableTicks: "100000",
    reservedTicks: "0",
  };
  const accounts = new Map<string, Account>([
    [alice.participantId, alice],
    [bob.participantId, bob],
  ]);
  const emitted: { type: MarketEmitType; event?: PublicEvent }[] = [];
  let seq = 0;
  const spec = demo(randomUUID(), baseNow);
  const emit = (
    market: string,
    type: MarketEmitType,
    detail?: { outcome: "YES" | "NO" | "CANCELLED" | "DISPUTED"; testResult: boolean },
  ) => {
    seq += 1;
    if (
      type === "MARKET_CLOSED" ||
      type === "RESOLUTION_PENDING" ||
      type === "MARKET_RESOLVED"
    ) {
      emitted.push({
        type,
        event: settlementEvent(String(seq), market, type, detail),
      });
    } else {
      emitted.push({ type });
    }
  };
  const exchange = new DemoExchange(accounts, emit, spec, baseNow);

  function assertAccounting(finalSettled: boolean) {
    const totalAccounts =
      BigInt(alice.availableTicks) +
      BigInt(bob.availableTicks) +
      BigInt(exchange.maker.availableTicks);
    expect(totalAccounts + exchange.vault.collateralTicks).toBe(BigInt(300000));
    expect(alice.reservedTicks).toBe("0");
    expect(bob.reservedTicks).toBe("0");
    expect(exchange.maker.reservedTicks).toBe("0");
    for (const acct of [alice, bob, exchange.maker]) {
      const net = exchange.journal
        .filter((j) => j.actor === acct.participantId)
        .reduce((sum, j) => sum + j.delta, BigInt(0));
      expect(BigInt(acct.availableTicks)).toBe(BigInt(100000) + net);
      expect(BigInt(acct.availableTicks) >= BigInt(0)).toBe(true);
    }
    const netVault = exchange.journal.reduce(
      (sum, j) => sum + (j.vaultDelta ?? BigInt(0)),
      BigInt(0),
    );
    expect(netVault).toBe(exchange.vault.collateralTicks);
    if (finalSettled) {
      expect(exchange.vault.collateralTicks).toBe(BigInt(0));
      expect(exchange.vault.yesSupply).toBe(0);
      expect(exchange.vault.noSupply).toBe(0);
      expect(exchange.funded.remaining).toEqual({ YES: 0, NO: 0 });
      expect(exchange.makerPositions).toEqual({
        YES: { available: 0, reserved: 0 },
        NO: { available: 0, reserved: 0 },
      });
      for (const pos of exchange.positions.values()) {
        expect(pos).toEqual({ YES: 0, NO: 0 });
      }
    }
  }

  return { alice, bob, accounts, spec, exchange, emitted, emit, assertAccounting };
}

test("exact decimal parsing and half-up rounding avoids binary float drift", () => {
  // In IEEE-754 JS floats, 5.025e-7 * 1e9 === 502.49999999999994 (Math.round -> 502).
  expect(Math.round(5.025e-7 * 1e9)).toBe(502);
  expect(fluxWattsToNanoRoundHalfUp(5.025e-7)).toEqual({
    rawNano: "502.5",
    rounded: 503,
  });
  expect(fluxWattsToNanoRoundHalfUp(5.195e-7)).toEqual({
    rawNano: "519.5",
    rounded: 520,
  });
  expect(fluxWattsToNanoRoundHalfUp("0.0000005195")).toEqual({
    rawNano: "519.5",
    rounded: 520,
  });
  expect(fluxWattsToNanoRoundHalfUp("5.1949999e-7")).toEqual({
    rawNano: "519.49999",
    rounded: 519,
  });
  expect(fluxWattsToNanoRoundHalfUp("5.2e-7")).toEqual({
    rawNano: "520",
    rounded: 520,
  });
  expect(compareDecimal("5.200e-7", "0.00000052")).toBe(0);
  expect(compareDecimal("5.200000001e-7", "5.2e-7")).toBe(1);
  expect(() => parseDecimal("NaN")).toThrow();
  expect(() => parseDecimal("1e500")).toThrow();
});

test("deterministic YES, NO and exact equality resolution distinguish verified vs fixture", () => {
  const baseNow = Date.UTC(2026, 11, 13, 18, 0, 0);
  const liveSpec = makeLiveSpec(baseNow, 520);
  const obsTime = liveSpec.episode!.rule.observationTime;
  const obsCompleteAt = Date.parse(obsTime) + 60000;

  // Before observation window completes -> PENDING (never settles early).
  const early = evaluateFeeds(
    liveSpec,
    [makeNoaaRow(obsTime, "5.3e-7")],
    [makeNoaaRow(obsTime, "5.3e-7")],
    obsCompleteAt - 1000,
    obsCompleteAt - 1000,
    true,
  );
  expect(early).toEqual({ status: "PENDING", retryAt: obsCompleteAt });

  // YES (strictly above threshold: 530 >= 520) -> verified live observation.
  const yes = evaluateFeeds(
    liveSpec,
    [makeNoaaRow(obsTime, "5.3e-7")],
    [makeNoaaRow(obsTime, "5.3e-7")],
    obsCompleteAt + 1000,
    obsCompleteAt + 1000,
    true,
  );
  expect(yes.status).toBe("RESOLVED");
  if (yes.status === "RESOLVED") {
    expect(yes.resolution.outcome).toBe("YES");
    expect(yes.resolution.verifierType).toBe("NOAA_SWPC_VERIFIED");
    expect(yes.resolution.evidence.verified).toBe(true);
    expect(yes.resolution.evidence.testResult).toBe(false);
    expect(yes.resolution.evidence.observedValue).toBe(530);
    expect(yes.resolution.evidence.sourceUrl).toBe(history);
  }

  // Exact equality (520 >= 520) AND exact half-up decimal boundary (519.5 -> 520 >= 520) -> YES.
  for (const exactFlux of ["5.2e-7", 5.195e-7]) {
    const eq = evaluateFeeds(
      liveSpec,
      [makeNoaaRow(obsTime, exactFlux)],
      [makeNoaaRow(obsTime, exactFlux)],
      obsCompleteAt + 5000,
      obsCompleteAt + 5000,
      true,
    );
    expect(eq.status).toBe("RESOLVED");
    if (eq.status === "RESOLVED") {
      expect(eq.resolution.outcome).toBe("YES");
      expect(eq.resolution.evidence.observedValue).toBe(520);
      expect(eq.resolution.evidence.reason).toBe("OBSERVED_AT_OR_ABOVE");
    }
  }

  // NO (below threshold: 519.499 -> 519 < 520).
  const no = evaluateFeeds(
    liveSpec,
    [makeNoaaRow(obsTime, "5.19499e-7")],
    [makeNoaaRow(obsTime, "5.19499e-7")],
    obsCompleteAt + 5000,
    obsCompleteAt + 5000,
    true,
  );
  expect(no.status).toBe("RESOLVED");
  if (no.status === "RESOLVED") {
    expect(no.resolution.outcome).toBe("NO");
    expect(no.resolution.evidence.observedValue).toBe(519);
    expect(no.resolution.evidence.reason).toBe("OBSERVED_BELOW");
  }

  // Fixture evaluation is ALWAYS tagged as a simulated test result, never verified.
  const fixtureSpec = demo(randomUUID(), baseNow);
  const fixtureRes = evaluateFixtureObservation(fixtureSpec, {
    observedFlux: "5.2e-7",
  });
  expect(fixtureRes.outcome).toBe("YES");
  expect(fixtureRes.verifierType).toBe("FIXTURE_TEST");
  expect(fixtureRes.evidence.verified).toBe(false);
  expect(fixtureRes.evidence.testResult).toBe(true);
  expect(fixtureRes.evidence.sourceUrl).toBeNull();
});

test("missing, stale, contradictory evidence and tampered rules produce DISPUTED", () => {
  const baseNow = Date.UTC(2026, 11, 13, 18, 0, 0);
  const liveSpec = makeLiveSpec(baseNow, 520);
  const obsMs = Date.parse(liveSpec.episode!.rule.observationTime);
  const obsTime = liveSpec.episode!.rule.observationTime;
  const obsCompleteAt = obsMs + 60000;
  const afterGrace = obsCompleteAt + OBSERVATION_GRACE_MS;

  // Missing data when feed has moved past obsTime -> DISPUTED (MISSING_DATA).
  const laterRow = makeNoaaRow(new Date(obsMs + 60000).toISOString(), "5.3e-7");
  const missing = evaluateFeeds(
    liveSpec,
    [laterRow],
    [laterRow],
    afterGrace,
    afterGrace,
    true,
  );
  expect(missing.status).toBe("DISPUTED");
  if (missing.status === "DISPUTED") {
    expect(missing.resolution.outcome).toBe("DISPUTED");
    expect(missing.resolution.evidence.reason).toBe("MISSING_DATA");
    expect(missing.resolution.evidence.verified).toBe(false);
  }

  // Stale feed (latest reading strictly older than observationTime) -> DISPUTED (STALE_EVIDENCE).
  const earlierRow = makeNoaaRow(new Date(obsMs - 60000).toISOString(), "5.3e-7");
  const staleFeed = evaluateFeeds(
    liveSpec,
    [earlierRow],
    [earlierRow],
    afterGrace,
    afterGrace,
    true,
  );
  expect(staleFeed.status).toBe("DISPUTED");
  if (staleFeed.status === "DISPUTED") {
    expect(staleFeed.resolution.evidence.reason).toBe("STALE_EVIDENCE");
  }

  // Evidence retrieved before the 60s observation window finished -> DISPUTED (STALE_EVIDENCE).
  const prematureRetrieval = evaluateFeeds(
    liveSpec,
    [makeNoaaRow(obsTime, "5.3e-7")],
    [makeNoaaRow(obsTime, "5.3e-7")],
    obsCompleteAt - 1000,
    obsCompleteAt + 1000,
    true,
  );
  expect(prematureRetrieval.status).toBe("DISPUTED");
  if (prematureRetrieval.status === "DISPUTED") {
    expect(prematureRetrieval.resolution.evidence.reason).toBe("STALE_EVIDENCE");
  }

  // Contradictory 6-hour vs 1-day feeds -> DISPUTED (CONTRADICTORY_EVIDENCE).
  const disagree = evaluateFeeds(
    liveSpec,
    [makeNoaaRow(obsTime, "5.3e-7")],
    [makeNoaaRow(obsTime, "5.1e-7")],
    obsCompleteAt + 1000,
    obsCompleteAt + 1000,
    true,
  );
  expect(disagree.status).toBe("DISPUTED");
  if (disagree.status === "DISPUTED") {
    expect(disagree.resolution.evidence.reason).toBe("CONTRADICTORY_EVIDENCE");
  }

  // Wrong satellite -> DISPUTED (CONTRADICTORY_EVIDENCE).
  const wrongSat = evaluateFeeds(
    liveSpec,
    [makeNoaaRow(obsTime, "5.3e-7", 19)],
    [makeNoaaRow(obsTime, "5.3e-7", 19)],
    obsCompleteAt + 1000,
    obsCompleteAt + 1000,
    true,
  );
  expect(wrongSat.status).toBe("DISPUTED");
  if (wrongSat.status === "DISPUTED") {
    expect(wrongSat.resolution.evidence.reason).toBe("CONTRADICTORY_EVIDENCE");
  }

  // Duplicate timestamp rows in one feed -> DISPUTED (CONTRADICTORY_EVIDENCE).
  const dup = evaluateFeeds(
    liveSpec,
    [makeNoaaRow(obsTime, "5.3e-7"), makeNoaaRow(obsTime, "5.3e-7")],
    [makeNoaaRow(obsTime, "5.3e-7")],
    obsCompleteAt + 1000,
    obsCompleteAt + 1000,
    true,
  );
  expect(dup.status).toBe("DISPUTED");
  if (dup.status === "DISPUTED") {
    expect(dup.resolution.evidence.reason).toBe("CONTRADICTORY_EVIDENCE");
  }

  // Tampered immutable rule -> DISPUTED (RULE_MISMATCH).
  const tampered = {
    ...liveSpec,
    episode: {
      ...liveSpec.episode!,
      rule: { ...liveSpec.episode!.rule, threshold: 1 },
    },
  };
  expect(revalidateRule(tampered).ok).toBe(false);
  const badRule = evaluateFeeds(
    tampered,
    [makeNoaaRow(obsTime, "5.3e-7")],
    [makeNoaaRow(obsTime, "5.3e-7")],
    obsCompleteAt + 1000,
    obsCompleteAt + 1000,
    true,
  );
  expect(badRule.status).toBe("DISPUTED");
  if (badRule.status === "DISPUTED") {
    expect(badRule.resolution.evidence.reason).toBe("RULE_MISMATCH");
  }
});

test("YES, NO and equality settlement pay 100/0, burn supplies and leave zero residuals", async () => {
  for (const [flux, expectedOutcome, alicePayout, bobPayout] of [
    ["5.3e-7", "YES", "1000", "0"],
    ["5.2e-7", "YES", "1000", "0"], // exact equality
    ["5.1e-7", "NO", "0", "500"],
  ] as const) {
    const baseNow = Date.UTC(2026, 11, 13, 18, 0, 0);
    const { alice, bob, spec, exchange, assertAccounting } =
      createFixtureHarness(baseNow);
    await exchange.buy(
      alice.participantId,
      randomUUID(),
      {
        marketId: spec.id,
        outcome: "YES",
        side: "BUY",
        tif: "IOC",
        quantity: 10,
        limitTick: 60,
      },
      baseNow,
    );
    await exchange.buy(
      bob.participantId,
      randomUUID(),
      {
        marketId: spec.id,
        outcome: "NO",
        side: "BUY",
        tif: "IOC",
        quantity: 5,
        limitTick: 50,
      },
      baseNow,
    );
    assertAccounting(false);

    // Close at exact server deadline.
    const closeMs = Date.parse(spec.closeAt);
    expect(() => exchange.close(closeMs - 1)).toThrow("NOT_EXPIRED");
    expect(exchange.close(closeMs)).toBe(true);
    expect(exchange.close(closeMs)).toBe(false); // idempotent close
    expect(exchange.makerPositions).toEqual({
      YES: { available: 90, reserved: 0 },
      NO: { available: 95, reserved: 0 },
    });

    const resolution = evaluateFixtureObservation(spec, { observedFlux: flux });
    expect(resolution.outcome).toBe(expectedOutcome);
    exchange.settle(resolution);
    assertAccounting(true);

    // Verify private payouts & burned shares.
    const alicePos = await exchange.position(alice.participantId, spec.id);
    const bobPos = await exchange.position(bob.participantId, spec.id);
    expect(alicePos.YES).toBe(0);
    expect(alicePos.NO).toBe(0);
    expect(alicePos.redemption).toMatchObject({
      outcome: expectedOutcome,
      payoutTicks: alicePayout,
      yesBurned: 10,
      noBurned: 0,
      costTicks: "560",
    });
    expect(bobPos.YES).toBe(0);
    expect(bobPos.NO).toBe(0);
    expect(bobPos.redemption).toMatchObject({
      outcome: expectedOutcome,
      payoutTicks: bobPayout,
      yesBurned: 0,
      noBurned: 5,
      costTicks: "235",
    });
    expect(alice.availableTicks).toBe(
      String(BigInt(100000 - 560) + BigInt(alicePayout)),
    );
    expect(bob.availableTicks).toBe(
      String(BigInt(100000 - 235) + BigInt(bobPayout)),
    );

    // Duplicate settlement is strictly idempotent (zero duplicate payouts or events).
    const journalLen = exchange.journal.length;
    const dup = exchange.settle(resolution);
    expect(dup).toEqual(resolution);
    expect(exchange.journal.length).toBe(journalLen);
    expect(alice.availableTicks).toBe(
      String(BigInt(100000 - 560) + BigInt(alicePayout)),
    );
    // Conflicting outcome or post-settlement cancellation is rejected.
    expect(() =>
      exchange.settle(
        evaluateFixtureObservation(spec, {
          observedFlux: expectedOutcome === "YES" ? "5.1e-7" : "5.3e-7",
        }),
      ),
    ).toThrow("ALREADY_SETTLED");
    expect(() => exchange.cancel("DISPUTE_UNRESOLVABLE")).toThrow(
      "ALREADY_SETTLED",
    );
  }
});

test("dispute preserves collateral and authorized policy cancellation pays 50 ticks per share", async () => {
  const baseNow = Date.UTC(2026, 11, 13, 18, 0, 0);
  const { alice, bob, spec, exchange, emitted, assertAccounting } =
    createFixtureHarness(baseNow);
  await exchange.buy(
    alice.participantId,
    randomUUID(),
    {
      marketId: spec.id,
      outcome: "YES",
      side: "BUY",
      tif: "IOC",
      quantity: 4,
      limitTick: 60,
    },
    baseNow,
  );
  await exchange.buy(
    bob.participantId,
    randomUUID(),
    {
      marketId: spec.id,
      outcome: "NO",
      side: "BUY",
      tif: "IOC",
      quantity: 6,
      limitTick: 50,
    },
    baseNow,
  );

  exchange.close(Date.parse(spec.closeAt));
  const dispute = evaluateFixtureObservation(spec, { missing: true });
  expect(dispute.outcome).toBe("DISPUTED");
  exchange.settle(dispute);
  expect(exchange.state).toBe("DISPUTED");
  // Collateral and shares stay intact on dispute (no forced settlement).
  expect(exchange.vault.collateralTicks).toBe(BigInt(10000));
  expect((await exchange.position(alice.participantId, spec.id)).YES).toBe(4);
  expect((await exchange.position(alice.participantId, spec.id)).redemption).toBeNull();
  assertAccounting(false);

  // Automatic YES/NO settlement of a disputed market is forbidden.
  expect(() =>
    exchange.settle(evaluateFixtureObservation(spec, { observedFlux: "5.3e-7" })),
  ).toThrow("ALREADY_DISPUTED");

  // Authorized cancellation under published policy pays exactly 50 ticks per YES and NO share.
  const cancelled = exchange.cancel(
    "DISPUTE_UNRESOLVABLE",
    Date.parse(spec.closeAt) + 180000,
  );
  expect(cancelled.outcome).toBe("CANCELLED");
  expect(cancelled.verifierType).toBe("POLICY_CANCELLATION");
  expect(exchange.state).toBe("CANCELLED");
  assertAccounting(true);

  // Alice had 4 YES (cost 224) -> payout 200 ticks.
  expect(alice.availableTicks).toBe(String(100000 - 224 + 200));
  expect((await exchange.position(alice.participantId, spec.id)).redemption).toMatchObject({
    outcome: "CANCELLED",
    payoutTicks: "200",
    yesBurned: 4,
    noBurned: 0,
  });
  // Bob had 6 NO (cost 282) -> payout 300 ticks.
  expect(bob.availableTicks).toBe(String(100000 - 282 + 300));
  expect((await exchange.position(bob.participantId, spec.id)).redemption).toMatchObject({
    outcome: "CANCELLED",
    payoutTicks: "300",
    yesBurned: 0,
    noBurned: 6,
  });
  // Duplicate cancellation is idempotent.
  expect(exchange.cancel("DISPUTE_UNRESOLVABLE")).toEqual(cancelled);
  expect(emitted.filter((e) => e.type === "MARKET_RESOLVED")).toHaveLength(2);
});

test("simultaneous close and buy serializes cleanly without overfill or residual reserves", async () => {
  const baseNow = Date.UTC(2026, 11, 13, 18, 0, 0);
  const { alice, bob, spec, exchange, assertAccounting } =
    createFixtureHarness(baseNow);
  const closeMs = Date.parse(spec.closeAt);

  // Race buy right before deadline, buy at exact deadline, and close at deadline.
  const [preBuy, closeResult, atDeadlineBuy] = await Promise.allSettled([
    exchange.buy(
      alice.participantId,
      randomUUID(),
      {
        marketId: spec.id,
        outcome: "YES",
        side: "BUY",
        tif: "IOC",
        quantity: 3,
        limitTick: 60,
      },
      closeMs - 1,
    ),
    Promise.resolve().then(() => exchange.close(closeMs)),
    exchange.buy(
      bob.participantId,
      randomUUID(),
      {
        marketId: spec.id,
        outcome: "YES",
        side: "BUY",
        tif: "IOC",
        quantity: 3,
        limitTick: 60,
      },
      closeMs,
    ),
  ]);
  expect(preBuy.status).toBe("fulfilled");
  expect(closeResult.status).toBe("fulfilled");
  expect(atDeadlineBuy.status).toBe("rejected");
  if (atDeadlineBuy.status === "rejected") {
    expect(atDeadlineBuy.reason).toBeInstanceOf(Rejected);
    expect(atDeadlineBuy.reason.message).toBe("CLOSED");
  }
  // Post-close buy is always rejected.
  await expect(
    exchange.buy(
      bob.participantId,
      randomUUID(),
      {
        marketId: spec.id,
        outcome: "NO",
        side: "BUY",
        tif: "IOC",
        quantity: 1,
        limitTick: 50,
      },
      closeMs - 5000,
    ),
  ).rejects.toThrow("CLOSED");

  // Offers cancelled, reserves zero, Maker available holds remaining 97 YES & 100 NO.
  expect(exchange.funded.remaining).toEqual({ YES: 0, NO: 0 });
  expect(exchange.makerPositions).toEqual({
    YES: { available: 97, reserved: 0 },
    NO: { available: 100, reserved: 0 },
  });
  exchange.settle(evaluateFixtureObservation(spec, { observedFlux: "5.2e-7" }));
  assertAccounting(true);
});

test("persisted close job recovers overdue work after a simulated restart", async () => {
  const baseNow = Date.UTC(2026, 11, 13, 18, 0, 0);
  const { alice, accounts, spec, exchange, emit } = createFixtureHarness(baseNow);
  await exchange.buy(
    alice.participantId,
    randomUUID(),
    {
      marketId: spec.id,
      outcome: "YES",
      side: "BUY",
      tif: "IOC",
      quantity: 2,
      limitTick: 60,
    },
    baseNow,
  );
  // Simulate a worker holding a lease that crashed before close committed.
  exchange.job.leaseToken = randomUUID();
  exchange.job.leaseUntil = Date.parse(spec.closeAt) + 30000;
  const persisted = JSON.stringify(exchange.exportState());

  // Restart into a brand-new process instance well past close + observation completion.
  const recoveredTime =
    Date.parse(spec.episode!.rule.observationTime) + 60000 + 120000;
  const restored = DemoExchange.restore(JSON.parse(persisted), accounts, emit);
  expect(restored.state).toBe("OPEN");
  expect(restored.job.phase).toBe("close");
  expect(restored.job.leaseUntil! < recoveredTime).toBe(true);

  // Overdue recovery: close first, then verify and settle atomically.
  expect(restored.close(recoveredTime)).toBe(true);
  expect(restored.job.phase).toBe("verify");
  const res = evaluateFixtureObservation(
    restored.funded.spec,
    { observedFlux: "5.2e-7" },
    recoveredTime,
  );
  restored.settle(res);
  expect(restored.state).toBe("RESOLVED");
  expect(restored.job.phase).toBe("settled");
  expect(restored.vault.collateralTicks).toBe(BigInt(0));
  expect(restored.vault.yesSupply).toBe(0);
  expect(restored.vault.noSupply).toBe(0);
  expect(alice.availableTicks).toBe(String(100000 - 112 + 200));
});

test("live worker fetches completed observation outside locks and never invokes a model", async () => {
  const baseNow = Date.UTC(2026, 11, 13, 18, 0, 0);
  const liveSpec = makeLiveSpec(baseNow, 520);
  const obsTime = liveSpec.episode!.rule.observationTime;
  const obsCompleteAt = Date.parse(obsTime) + 60000;

  let insideTx = false;
  let fetchedInsideTx = false;
  const queries: string[] = [];
  const fetcher = vi.fn(async (url: string) => {
    expect([feed, history]).toContain(url);
    if (insideTx) fetchedInsideTx = true;
    return [makeNoaaRow(obsTime, "5.2e-7")];
  });

  const makerId = randomUUID();
  const buyerId = randomUUID();
  const mockClient = {
    query: vi.fn(async (sql: string) => {
      queries.push(sql);
      if (sql === "BEGIN") {
        insideTx = true;
        return { rows: [], rowCount: 0 };
      }
      if (sql === "COMMIT" || sql === "ROLLBACK") {
        insideTx = false;
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("UPDATE settlement_jobs") && sql.includes("RETURNING phase")) {
        return { rows: [{ phase: "verify" }], rowCount: 1 };
      }
      if (sql.includes("FROM markets WHERE id=$1 FOR UPDATE")) {
        return {
          rows: [{ id: liveSpec.id, maker: makerId, spec: liveSpec, state: "CLOSED", outcome: null }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM market_vaults")) {
        return {
          rows: [{ collateral_ticks: "10000", yes_supply: 100, no_supply: 100 }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM orders WHERE market_id=$1 AND remaining_qty>0")) {
        return { rows: [{ n: 0 }], rowCount: 1 };
      }
      if (sql.includes("FROM accounts")) {
        return {
          rows: [buyerId, makerId].sort().map((id) => ({ participant_id: id })),
          rowCount: 2,
        };
      }
      if (sql.includes("FROM positions WHERE market_id=$1")) {
        return {
          rows: [
            { participant_id: buyerId, outcome: "YES", available_qty: 10, reserved_qty: 0, cost_ticks: "560" },
            { participant_id: makerId, outcome: "YES", available_qty: 90, reserved_qty: 0, cost_ticks: "0" },
            { participant_id: makerId, outcome: "NO", available_qty: 100, reserved_qty: 0, cost_ticks: "0" },
          ],
          rowCount: 3,
        };
      }
      if (sql.includes("UPDATE event_cursor_lock")) {
        return { rows: [{ cursor_id: "12" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }),
    release: vi.fn(),
  };

  const mockPool = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes("UPDATE settlement_jobs") && sql.includes("FOR UPDATE SKIP LOCKED")) {
        return { rows: [{ market_id: liveSpec.id, phase: "verify" }], rowCount: 1 };
      }
      if (sql.includes("SELECT spec,state FROM markets")) {
        return { rows: [{ spec: liveSpec, state: "CLOSED" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }),
    connect: vi.fn(async () => mockClient),
  } as unknown as Pool;

  // Notice: no MINIMAX_API_KEY env is configured; model is never called.
  const worked = await runSettlement(mockPool, {
    fetcher,
    now: () => obsCompleteAt + 5000,
    finalAttempt: true,
  });
  expect(worked).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetchedInsideTx).toBe(false);
  expect(queries.some((q) => q.includes("INSERT INTO redemptions"))).toBe(true);
  expect(queries.some((q) => q.includes("UPDATE market_vaults SET collateral_ticks=0"))).toBe(true);
  expect(queries.some((q) => q.includes("UPDATE positions SET available_qty=0,reserved_qty=0"))).toBe(true);
  expect(queries.some((q) => q.includes("INSERT INTO resolutions"))).toBe(true);
  expect(queries.some((q) => q.includes("UPDATE event_cursor_lock"))).toBe(true);

  // Verify live observation rejects HTTP failures after grace window with DISPUTED (MISSING_DATA).
  const offline = await verifyLiveObservation(
    liveSpec,
    obsCompleteAt + OBSERVATION_GRACE_MS + 1000,
    {
      fetcher: async () => {
        throw Error("Network down");
      },
      finalAttempt: true,
    },
  );
  expect(offline.status).toBe("DISPUTED");
  if (offline.status === "DISPUTED") {
    expect(offline.resolution.evidence.reason).toBe("MISSING_DATA");
  }
});

test("public event projection strictly distinguishes live vs fixture and rejects injected DB text", () => {
  const marketId = randomUUID();
  const liveYes = settlementEvent("10", marketId, "MARKET_RESOLVED", {
    outcome: "YES",
    testResult: false,
  });
  const fixtureYes = settlementEvent("11", marketId, "MARKET_RESOLVED", {
    outcome: "YES",
    testResult: true,
  });
  expect(publicEvent(liveYes).description).toBe("Verified observation resolved YES.");
  expect(publicEvent(fixtureYes).description).toContain("Simulated test fixture");
  expect(publicEvent(fixtureYes).description).toContain("not a verified observation");

  // Untrusted DB description injected into MARKET_RESOLVED is rejected.
  expect(() =>
    publicEvent({ ...liveYes, description: "Injected secret payout=1000" }),
  ).toThrow("Unexpected event");

  // MARKET_CLOSED and RESOLUTION_PENDING overwrite arbitrary DB text with fixed templates.
  const closed = settlementEvent("12", marketId, "MARKET_CLOSED");
  expect(
    publicEvent({ ...closed, description: "injected" }).description,
  ).toBe(closed.description);

  // Cancellation resolution preserves testResult distinction.
  const cancelRes = buildCancellationResolution(demo(marketId), "OPERATOR_EMERGENCY");
  expect(cancelRes.outcome).toBe("CANCELLED");
  expect(cancelRes.verifierType).toBe("POLICY_CANCELLATION");
  expect(cancelRes.evidence.testResult).toBe(true);
  expect(cancelRes.evidence.verified).toBe(false);
});

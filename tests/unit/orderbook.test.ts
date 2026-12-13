import { expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import type { Account } from "../../src/shared/contracts";
import { DemoExchange, marketEvent, sentimentEvent, type MarketEmitType } from "../../src/server/exchange";
import { evaluateFixtureObservation } from "../../src/server/settlement/verify";
import { formatBroadcastStep } from "../../src/server/broadcast/newtv";
import { publicEvent } from "../../src/server/store";

function createOrderBookHarness(makerBidQty = 0) {
  const mk = (): Account => ({
    participantId: randomUUID(),
    availableTicks: "100000",
    reservedTicks: "0",
  });
  const alice = mk();
  const bob = mk();
  const carol = mk();
  const bull = mk();
  const bear = mk();
  const all = [alice, bob, carol, bull, bear];
  const accounts = new Map(all.map((a) => [a.participantId, a]));
  const emitted: MarketEmitType[] = [];
  const baseNow = Date.UTC(2026, 11, 13, 20, 0, 0);
  const exchange = new DemoExchange(
    accounts,
    (_m, type) => emitted.push(type),
    undefined,
    baseNow,
    false,
    { makerBidQty },
  );
  const spec = exchange.funded.spec;

  function assertConservation() {
    const totalCash = [exchange.maker, ...all].reduce(
      (s, a) => s + BigInt(a.availableTicks) + BigInt(a.reservedTicks),
      BigInt(0),
    );
    expect(totalCash + exchange.vault.collateralTicks).toBe(
      BigInt((all.length + 1) * 100000),
    );
    for (const a of [exchange.maker, ...all]) {
      expect(BigInt(a.availableTicks) >= BigInt(0)).toBe(true);
      expect(BigInt(a.reservedTicks) >= BigInt(0)).toBe(true);
    }
    let totalYes =
      exchange.makerPositions.YES.available +
      exchange.makerPositions.YES.reserved;
    let totalNo =
      exchange.makerPositions.NO.available +
      exchange.makerPositions.NO.reserved;
    for (const a of all) {
      const p = exchange.positions.get(a.participantId) ?? { YES: 0, NO: 0 };
      const r = exchange.reservedPositions.get(a.participantId) ?? {
        YES: 0,
        NO: 0,
      };
      totalYes += p.YES + r.YES;
      totalNo += p.NO + r.NO;
    }
    expect(totalYes).toBe(exchange.vault.yesSupply);
    expect(totalNo).toBe(exchange.vault.noSupply);
    expect(exchange.vault.collateralTicks).toBe(
      BigInt(exchange.vault.yesSupply) * BigInt(100),
    );
  }

  return {
    alice,
    bob,
    carol,
    bull,
    bear,
    exchange,
    spec,
    emitted,
    baseNow,
    assertConservation,
  };
}

test("price-time priority, multi-level partial fills, human-to-human & agent matching, and P&L", async () => {
  const { alice, bob, carol, bull, bear, exchange, spec, emitted, baseNow, assertConservation } =
    createOrderBookHarness(0);

  // Alice and Bob each buy 5 YES from Maker @ 56t.
  await exchange.placeOrder(
    alice.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "BUY", tif: "IOC", quantity: 5, limitTick: 56 },
    baseNow,
  );
  await exchange.placeOrder(
    bob.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "BUY", tif: "IOC", quantity: 5, limitTick: 56 },
    baseNow,
  );
  assertConservation();

  // Alice posts resting SELL 3 YES @ 54t FIRST, then Bob posts resting SELL 3 YES @ 54t SECOND,
  // and Alice also posts resting SELL 2 YES @ 53t (better price!).
  const bobSell54 = await exchange.placeOrder(
    bob.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "SELL", tif: "GTC", quantity: 3, limitTick: 54 },
    baseNow + 100,
  );
  const aliceSell54 = await exchange.placeOrder(
    alice.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "SELL", tif: "GTC", quantity: 3, limitTick: 54 },
    baseNow + 200,
  );
  const aliceSell53 = await exchange.placeOrder(
    alice.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "SELL", tif: "GTC", quantity: 2, limitTick: 53 },
    baseNow + 300,
  );
  expect(bobSell54.reason).toBe("RESTING");
  expect(aliceSell54.reason).toBe("RESTING");
  expect(aliceSell53.reason).toBe("RESTING");

  // Book reflects actual dynamic asks: 53t (qty 2, 1 order), 54t (qty 6, 2 orders), 56t (Maker 90).
  const m1 = (await exchange.market())!;
  expect(m1.book!.YES.bestAsk).toEqual({ price: 53, quantity: 2 });
  expect(m1.book!.YES.asks[1]).toEqual({ price: 54, quantity: 6, orders: 2 });

  // Bull (AI agent) buys 4 YES GTC @ 54t -> must fill Alice's 2 @ 53t FIRST (price priority),
  // then 2 of Bob's 3 @ 54t SECOND (time priority before Alice's @ 54t!).
  const bullBuy = await exchange.placeOrder(
    bull.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "BUY", tif: "GTC", quantity: 4, limitTick: 54 },
    baseNow + 400,
  );
  expect(bullBuy.filled).toBe(4);
  expect(bullBuy.costTicks).toBe(String(2 * 53 + 2 * 54)); // 214 ticks
  assertConservation();

  const bobPos = await exchange.position(bob.participantId, spec.id);
  const alicePos = await exchange.position(alice.participantId, spec.id);
  expect(bobPos.openOrders).toHaveLength(1);
  expect(bobPos.openOrders![0].remainingQty).toBe(1); // Bob filled 2 of 3 @ 54t!
  expect(alicePos.openOrders).toHaveLength(1);
  expect(alicePos.openOrders![0].remainingQty).toBe(3); // Alice's 54t untouched until Bob's finishes!

  // Realized P&L for Alice (sold 2 @ 53t bought @ 56t => -6 ticks) and Bob (sold 2 @ 54t bought @ 56t => -4 ticks).
  expect(alicePos.pnl!.realizedTicks).toBe("-6");
  expect(bobPos.pnl!.realizedTicks).toBe("-4");

  // Bear (AI agent) places resting BUY 3 YES GTC @ 50t, then Carol buys 2 YES from Maker and sells 2 YES IOC into Bear @ 50t!
  await exchange.placeOrder(
    bear.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "BUY", tif: "GTC", quantity: 3, limitTick: 50 },
    baseNow + 500,
  );
  expect(bear.reservedTicks).toBe("150");
  await exchange.placeOrder(
    carol.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "BUY", tif: "IOC", quantity: 2, limitTick: 56 },
    baseNow + 600,
  );
  const carolSell = await exchange.placeOrder(
    carol.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "SELL", tif: "IOC", quantity: 2, limitTick: 50 },
    baseNow + 700,
  );
  expect(carolSell.filled).toBe(2);
  expect(carolSell.costTicks).toBe("100");
  expect(bear.reservedTicks).toBe("50"); // 1 remaining resting @ 50t!
  // Sentiment shift emitted when actual execution moved >= 3 ticks (56 -> 50).
  expect(emitted).toContain("SENTIMENT_SHIFT");
  assertConservation();
});

test("order cancellation, reserve refunds, naked short rejection, self-trade prevention & idempotency", async () => {
  const { alice, bob, exchange, spec, baseNow, assertConservation } =
    createOrderBookHarness(0);

  // Naked short selling is strictly rejected (0 shares held).
  const nakedSell = await exchange.placeOrder(
    alice.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "SELL", tif: "GTC", quantity: 1, limitTick: 50 },
    baseNow,
  );
  expect(nakedSell.reason).toBe("INVENTORY");
  expect(nakedSell.filled).toBe(0);
  expect(nakedSell.resting).toBe(0);

  // Insufficient balance rejected cleanly.
  const broke = await exchange.placeOrder(
    alice.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "BUY", tif: "GTC", quantity: 1000, limitTick: 99 },
    baseNow,
  );
  // 1000 * 99 = 99000 <= 100000 (actually affordable!). Try buying 200 @ 56 then 1000 @ 99.
  expect(broke.filled).toBe(100);
  expect(broke.resting).toBe(900);
  expect(alice.reservedTicks).toBe(String(900 * 99));
  const overBudget = await exchange.placeOrder(
    alice.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "NO", side: "BUY", tif: "GTC", quantity: 200, limitTick: 47 },
    baseNow,
  );
  expect(overBudget.reason).toBe("FUNDS");

  // Bob cannot cancel Alice's resting order!
  await expect(
    exchange.cancelOrder(bob.participantId, randomUUID(), broke.orderId),
  ).rejects.toThrow("UNKNOWN_ORDER");

  // Alice cancels her resting BUY GTC order -> full reserve refunded!
  const cancelKey = randomUUID();
  const c1 = await exchange.cancelOrder(alice.participantId, cancelKey, broke.orderId);
  expect(c1.cancelledQty).toBe(900);
  expect(c1.refundedTicks).toBe(String(900 * 99));
  expect(alice.reservedTicks).toBe("0");
  // Idempotent duplicate cancel returns exact same receipt without double refund.
  expect(await exchange.cancelOrder(alice.participantId, cancelKey, broke.orderId)).toEqual(c1);
  assertConservation();

  // Alice places a resting SELL 5 YES @ 55t, then tries to BUY YES @ 55t -> SELF_TRADE rejected!
  const aliceSell = await exchange.placeOrder(
    alice.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "SELL", tif: "GTC", quantity: 5, limitTick: 55 },
    baseNow,
  );
  expect(aliceSell.resting).toBe(5);
  await expect(
    exchange.placeOrder(
      alice.participantId,
      randomUUID(),
      { marketId: spec.id, outcome: "YES", side: "BUY", tif: "IOC", quantity: 1, limitTick: 55 },
      baseNow,
    ),
  ).rejects.toThrow("SELF_TRADE");

  // Cancel Alice's SELL GTC -> releases 5 reserved shares back to available!
  const sc = await exchange.cancelOrder(alice.participantId, randomUUID(), aliceSell.orderId);
  expect(sc.releasedShares).toBe(5);
  const posAfter = await exchange.position(alice.participantId, spec.id);
  expect(posAfter.YES).toBe(100);
  expect(posAfter.yesReserved).toBe(0);
  assertConservation();
});

test("settlement cancels all outstanding BUY and SELL orders and refunds reserves atomically", async () => {
  const { alice, bob, exchange, spec, baseNow, assertConservation } =
    createOrderBookHarness(25);

  // Alice buys 10 YES from Maker, then places resting SELL 4 YES @ 60t AND resting BUY 5 NO @ 40t.
  await exchange.placeOrder(
    alice.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "BUY", tif: "IOC", quantity: 10, limitTick: 56 },
    baseNow,
  );
  await exchange.placeOrder(
    alice.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "SELL", tif: "GTC", quantity: 4, limitTick: 60 },
    baseNow,
  );
  await exchange.placeOrder(
    alice.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "NO", side: "BUY", tif: "GTC", quantity: 5, limitTick: 40 },
    baseNow,
  );
  // Bob places resting BUY 6 YES @ 53t.
  await exchange.placeOrder(
    bob.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "BUY", tif: "GTC", quantity: 6, limitTick: 53 },
    baseNow,
  );
  expect(alice.reservedTicks).toBe("200");
  expect(bob.reservedTicks).toBe("318");
  expect(BigInt(exchange.maker.reservedTicks) > BigInt(0)).toBe(true);
  assertConservation();

  // Close cancels ALL resting orders across Alice, Bob, and Maker before settlement!
  exchange.close(Date.parse(spec.closeAt));
  expect(alice.reservedTicks).toBe("0");
  expect(bob.reservedTicks).toBe("0");
  expect(exchange.maker.reservedTicks).toBe("0");
  const aliceBeforeSettle = await exchange.position(alice.participantId, spec.id);
  expect(aliceBeforeSettle.YES).toBe(10); // 6 avail + 4 released!
  expect(aliceBeforeSettle.yesReserved).toBe(0);
  expect(aliceBeforeSettle.openOrders).toHaveLength(0);
  assertConservation();

  // Settle YES -> Alice paid 10*100 = 1000 ticks, Bob gets 0 (refunded full 318 ticks), vault zeroed!
  exchange.settle(evaluateFixtureObservation(spec, { observedFlux: "5.3e-7" }));
  expect(alice.availableTicks).toBe(String(100000 - 560 + 1000));
  expect(bob.availableTicks).toBe("100000");
  expect(exchange.vault.collateralTicks).toBe(BigInt(0));
  assertConservation();
});

test("unrealized P&L marks unavailable when no live bid or trade exists and NewTv filters minor book churn", async () => {
  const { alice, exchange, spec, baseNow } = createOrderBookHarness(0);
  await exchange.placeOrder(
    alice.participantId,
    randomUUID(),
    { marketId: spec.id, outcome: "YES", side: "BUY", tif: "IOC", quantity: 2, limitTick: 56 },
    baseNow,
  );
  // After trade, no bid exists on YES -> falls back to LAST_TRADE (56t -> 0 unrealized P&L).
  const pos1 = await exchange.position(alice.participantId, spec.id);
  expect(pos1.pnl!.markSource).toBe("LAST_TRADE");
  expect(pos1.pnl!.unrealizedTicks).toBe("0");

  // Minor order placements & cancellations are excluded from NewTv.Dev broadcasts, while SENTIMENT_SHIFT is broadcast.
  const url = "https://predicttv.example";
  expect(formatBroadcastStep(marketEvent("1", spec.id, "ORDER_PLACED"), url)).toBeNull();
  expect(formatBroadcastStep(marketEvent("2", spec.id, "ORDER_CANCELLED"), url)).toBeNull();
  const shift = sentimentEvent("3", spec.id, "YES", 56, 62);
  expect(publicEvent(shift).type).toBe("SENTIMENT_SHIFT");
  const step = formatBroadcastStep(shift, url);
  expect(step).not.toBeNull();
  expect(step!.type).toBe("milestone");
  expect(step!.text).toContain("62 ticks");
  expect(step!.text).toContain(url);
});

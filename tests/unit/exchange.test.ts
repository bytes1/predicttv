import { expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { buySchema, type Buy } from "../../src/shared/market";
import { DemoExchange, execute, fund } from "../../src/server/exchange";

function setup() {
  const actor = randomUUID(),
    account = {
      participantId: actor,
      availableTicks: "100000",
      reservedTicks: "0",
    };
  const exchange = new DemoExchange(new Map([[actor, account]]), () => {});
  const { spec, collateral, remaining } = exchange.funded;
  const order: Buy = {
    marketId: spec.id,
    side: "BUY",
    outcome: "YES",
    tif: "IOC",
    limitTick: 60,
    quantity: 10,
  };
  function check() {
    const pos = exchange.positions.get(actor) ?? { YES: 0, NO: 0 };
    for (const s of ["YES", "NO"] as const) {
      expect(pos[s] + remaining[s]).toBe(spec.pairs);
      expect(Math.min(pos[s], remaining[s])).toBeGreaterThanOrEqual(0);
    }
    expect(collateral).toBe(BigInt(spec.pairs * 100));
    for (const a of [exchange.maker, account]) {
      const net = exchange.journal
        .filter((j) => j.actor === a.participantId)
        .reduce((n, j) => n + j.delta, BigInt(0));
      expect(BigInt(a.availableTicks)).toBe(BigInt(100000) + net);
      expect(BigInt(a.availableTicks) >= BigInt(0)).toBe(true);
      expect(a.reservedTicks).toBe("0");
    }
    expect(
      BigInt(account.availableTicks) +
        BigInt(exchange.maker.availableTicks) +
        collateral,
    ).toBe(BigInt(200000));
  }
  check();
  async function buy(overrides: Partial<Buy> = {}, key = randomUUID()) {
    try {
      return await exchange.buy(actor, key, { ...order, ...overrides });
    } finally {
      check();
    }
  }
  return { exchange, account, spec, order, buy };
}
test("backed asks, actual resting price, retry and conflict", async () => {
  const { exchange, account, buy } = setup(),
    key = randomUUID();
  const first = await buy({}, key);
  expect(first).toMatchObject({ filled: 10, costTicks: "560", price: 56 });
  expect(await buy({}, key)).toEqual(first);
  await expect(buy({ quantity: 1 }, key)).rejects.toThrow("KEY_CONFLICT");
  expect((await buy({ outcome: "NO" })).costTicks).toBe("470");
  expect(account.availableTicks).toBe("98970");
  expect(exchange.trades).toHaveLength(2);
});
test("cap, insufficient funds, partial, empty, self-trade and deadline", async () => {
  const { exchange, buy, spec, order } = setup();
  expect((await buy({ limitTick: 55 })).reason).toBe("CAP");
  await buy({ outcome: "NO", quantity: 100 });
  expect((await buy({ quantity: 1000, limitTick: 99 })).reason).toBe("FUNDS");
  expect(await buy({ quantity: 110 })).toMatchObject({
    filled: 100,
    cancelled: 10,
  });
  expect((await buy()).reason).toBe("EMPTY");
  expect((await exchange.market())?.YES).toBeNull();
  await expect(
    exchange.buy(exchange.maker.participantId, randomUUID(), order),
  ).rejects.toThrow("SELF_TRADE");
  expect(() =>
    execute(
      spec,
      { YES: 1, NO: 1 },
      BigInt(100000),
      order,
      Date.parse(spec.closeAt),
    ),
  ).toThrow("CLOSED");
  expect(() => fund(spec, BigInt(9999), Date.now())).toThrow();
});
test("strict buy-only IOC contract", () => {
  const { order } = setup();
  for (const patch of [
    { quantity: 0 },
    { quantity: 1.1 },
    { quantity: 1001 },
    { limitTick: 100 },
    { limitTick: 0 },
    { side: "SELL" },
    { tif: "GTC" },
    { actor_id: "other" },
  ])
    expect(buySchema.safeParse({ ...order, ...patch }).success).toBe(false);
});

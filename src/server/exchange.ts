import { createHash, randomUUID } from "node:crypto";
import { demo } from "./agents/episode";
import {
  buySchema,
  launchSchema,
  resolutionSchema,
  type Buy,
  type CancelPolicy,
  type ExecutedOrder,
  type Launch,
  type Market,
  type MarketState,
  type MarketStats,
  type Position,
  type Receipt,
  type Redemption,
  type Resolution,
  type ResolutionOutcome,
} from "../shared/market";
import type { Account, PublicEvent } from "../shared/contracts";
import {
  buildCancellationResolution,
  revalidateRule,
} from "./settlement/verify";

export class Rejected extends Error {}
export interface Exchange {
  market(id?: string): Promise<Market>;
  position(actor: string, id: string): Promise<Position>;
  buy(actor: string, key: string, order: Buy): Promise<Receipt>;
}
export const fingerprint = (value: Buy | Launch) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function fund(input: Launch, balance: bigint, now: number) {
  const spec = launchSchema.parse(input);
  const collateral = BigInt(spec.pairs) * BigInt(100);
  if (Date.parse(spec.closeAt) <= now || collateral > balance)
    throw new Rejected("UNFUNDED_OR_CLOSED");
  return { spec, collateral, remaining: { YES: spec.pairs, NO: spec.pairs } };
}
export const ZERO_STATS: MarketStats = {
  participants: 0,
  trades: 0,
  volumeShares: 0,
  volumeTicks: "0",
};
export function quote(
  m: Launch,
  left: Pick<Position, "YES" | "NO">,
  now: number,
  state: MarketState = "OPEN",
  resolution: Resolution | null = null,
  stats: MarketStats = ZERO_STATS,
): Market {
  const open = state === "OPEN" && now < Date.parse(m.closeAt);
  return {
    id: m.id,
    question: m.question,
    fixture: m.fixture,
    closeAt: m.closeAt,
    episode: m.episode && {
      ...m.episode,
      Bull: { ...m.episode.Bull, buy: null },
      Bear: { ...m.episode.Bear, buy: null },
    },
    observationAt: m.episode?.rule.observationTime ?? null,
    state,
    open,
    YES: open && left.YES ? { price: m.yes, quantity: left.YES } : null,
    NO: open && left.NO ? { price: m.no, quantity: left.NO } : null,
    stats,
    resolution,
  };
}
// IOC has no resting buyer balance. Check the full cap, then debit only the execution.
export function execute(
  m: Launch,
  left: Pick<Position, "YES" | "NO">,
  balance: bigint,
  b: Buy,
  now: number,
): Receipt {
  if (m.id !== b.marketId || now >= Date.parse(m.closeAt))
    throw new Rejected("CLOSED");
  const tick = b.outcome === "YES" ? m.yes : m.no;
  const reason =
    balance < BigInt(b.limitTick * b.quantity)
      ? "FUNDS"
      : !left[b.outcome]
        ? "EMPTY"
        : tick > b.limitTick
          ? "CAP"
          : left[b.outcome] < b.quantity
            ? "PARTIAL"
            : "FILLED";
  const filled =
    reason === "FILLED" || reason === "PARTIAL"
      ? Math.min(b.quantity, left[b.outcome])
      : 0;
  return {
    orderId: randomUUID(),
    outcome: b.outcome,
    filled,
    cancelled: b.quantity - filled,
    price: filled ? tick : null,
    costTicks: String(BigInt(tick) * BigInt(filled)),
    reason,
  };
}

export function computePayoutTicks(
  outcome: "YES" | "NO" | "CANCELLED",
  yesQty: number,
  noQty: number,
): bigint {
  if (outcome === "YES") return BigInt(yesQty) * BigInt(100);
  if (outcome === "NO") return BigInt(noQty) * BigInt(100);
  return BigInt(yesQty + noQty) * BigInt(50);
}

export const CLOSED_DESCRIPTION =
  "The paper market closed and remaining offers were cancelled.";
export const PENDING_DESCRIPTION =
  "Oracle is verifying the completed observation.";
export const RESOLVED_DESCRIPTIONS = {
  live: {
    YES: "Verified observation resolved YES.",
    NO: "Verified observation resolved NO.",
    DISPUTED:
      "Observation disputed due to missing, stale, or conflicting evidence.",
    CANCELLED: "Market cancelled under published policy.",
  },
  fixture: {
    YES: "Simulated test fixture resolved YES (not a verified observation).",
    NO: "Simulated test fixture resolved NO (not a verified observation).",
    DISPUTED: "Simulated test fixture disputed (not a verified observation).",
    CANCELLED:
      "Simulated test fixture cancelled under test policy (not a verified observation).",
  },
} as const;
export const ALLOWED_RESOLVED_DESCRIPTIONS: ReadonlySet<string> = new Set([
  ...Object.values(RESOLVED_DESCRIPTIONS.live),
  ...Object.values(RESOLVED_DESCRIPTIONS.fixture),
]);

export function marketEvent(
  id: string,
  marketRef: string,
  type: "MARKET_OPENED" | "TRADE_EXECUTED",
): PublicEvent {
  return {
    id,
    version: 1,
    type,
    marketRef,
    actorPublicName: null,
    targetBuilding: "exchange",
    occurredAt: new Date().toISOString(),
    description:
      type === "MARKET_OPENED"
        ? "A paper market opened."
        : "A paper order was filled.",
  };
}

export function settlementEvent(
  id: string,
  marketRef: string,
  type: "MARKET_CLOSED" | "RESOLUTION_PENDING" | "MARKET_RESOLVED",
  detail?: { outcome: ResolutionOutcome; testResult: boolean },
): PublicEvent {
  if (type === "MARKET_CLOSED") {
    return {
      id,
      version: 1,
      type,
      marketRef,
      actorPublicName: "Maker",
      targetBuilding: "exchange",
      occurredAt: new Date().toISOString(),
      description: CLOSED_DESCRIPTION,
    };
  }
  if (type === "RESOLUTION_PENDING") {
    return {
      id,
      version: 1,
      type,
      marketRef,
      actorPublicName: "Oracle",
      targetBuilding: "observatory",
      occurredAt: new Date().toISOString(),
      description: PENDING_DESCRIPTION,
    };
  }
  if (!detail) throw Error("Missing settlement detail");
  return {
    id,
    version: 1,
    type,
    marketRef,
    actorPublicName: "Oracle",
    targetBuilding: "observatory",
    occurredAt: new Date().toISOString(),
    description:
      RESOLVED_DESCRIPTIONS[detail.testResult ? "fixture" : "live"][
        detail.outcome
      ],
  };
}

export function replay(old: { hash: string; result: Receipt }, hash: string) {
  if (old.hash !== hash) throw new Rejected("KEY_CONFLICT");
  return old.result;
}

export type MarketEmitType =
  | "MARKET_OPENED"
  | "TRADE_EXECUTED"
  | "MARKET_CLOSED"
  | "RESOLUTION_PENDING"
  | "MARKET_RESOLVED";

export interface SettlementJobState {
  marketId: string;
  dedupeKey: string;
  phase: "close" | "verify" | "settled" | "disputed" | "cancelled";
  runAfter: string;
  leaseToken: string | null;
  leaseUntil: number | null;
  attempts: number;
}

export interface DemoSnapshot {
  maker: Account;
  spec: Launch;
  state: MarketState;
  closedAt: string | null;
  remaining: { YES: number; NO: number };
  makerPositions: {
    YES: { available: number; reserved: number };
    NO: { available: number; reserved: number };
  };
  vault: { collateralTicks: string; yesSupply: number; noSupply: number };
  positions: [string, { YES: number; NO: number }][];
  costBasis: [string, string][];
  redemptions: [string, Redemption][];
  resolution: Resolution | null;
  job: SettlementJobState;
  journal: {
    actor: string;
    delta: string;
    operation: string;
    reason: string;
    vaultDelta: string;
  }[];
  trades: Receipt[];
  executedOrders?: [string, ExecutedOrder[]][];
  operations: [string, { hash: string; result: Receipt }][];
}

export class DemoExchange implements Exchange {
  readonly maker: Account = {
    participantId: randomUUID(),
    availableTicks: "100000",
    reservedTicks: "0",
  };
  readonly funded;
  readonly positions = new Map<string, { YES: number; NO: number }>();
  readonly costBasis = new Map<string, bigint>();
  readonly redemptions = new Map<string, Redemption>();
  readonly executedOrders = new Map<string, ExecutedOrder[]>();
  readonly journal: {
    actor: string;
    delta: bigint;
    operation: string;
    reason?: string;
    vaultDelta?: bigint;
  }[] = [];
  readonly trades: Receipt[] = [];
  state: MarketState = "OPEN";
  closedAt: string | null = null;
  resolution: Resolution | null = null;
  readonly makerPositions: {
    YES: { available: number; reserved: number };
    NO: { available: number; reserved: number };
  };
  readonly vault: {
    collateralTicks: bigint;
    yesSupply: number;
    noSupply: number;
  };
  job: SettlementJobState;
  private operations = new Map<string, { hash: string; result: Receipt }>();
  constructor(
    private accounts: Map<string, Account>,
    private emit: (
      market: string,
      type: MarketEmitType,
      detail?: { outcome: ResolutionOutcome; testResult: boolean },
    ) => void,
    spec: Launch = demo(randomUUID()),
    now = Date.now(),
    skipInit = false,
  ) {
    if (!spec.fixture) throw new Rejected("FIXTURE_ONLY");
    if (skipInit) {
      const parsed = launchSchema.parse(spec);
      this.funded = {
        spec: parsed,
        collateral: BigInt(parsed.pairs) * BigInt(100),
        remaining: { YES: 0, NO: 0 },
      };
      this.makerPositions = {
        YES: { available: 0, reserved: 0 },
        NO: { available: 0, reserved: 0 },
      };
      this.vault = { collateralTicks: BigInt(0), yesSupply: 0, noSupply: 0 };
      this.job = {
        marketId: parsed.id,
        dedupeKey: "settle:" + parsed.id,
        phase: "close",
        runAfter: parsed.closeAt,
        leaseToken: null,
        leaseUntil: null,
        attempts: 0,
      };
      return;
    }
    this.funded = fund(spec, BigInt(this.maker.availableTicks), now);
    this.maker.availableTicks = String(
      BigInt(this.maker.availableTicks) - this.funded.collateral,
    );
    this.makerPositions = {
      YES: { available: 0, reserved: this.funded.spec.pairs },
      NO: { available: 0, reserved: this.funded.spec.pairs },
    };
    this.vault = {
      collateralTicks: this.funded.collateral,
      yesSupply: this.funded.spec.pairs,
      noSupply: this.funded.spec.pairs,
    };
    this.job = {
      marketId: spec.id,
      dedupeKey: "settle:" + spec.id,
      phase: "close",
      runAfter: spec.closeAt,
      leaseToken: null,
      leaseUntil: null,
      attempts: 0,
    };
    this.journal.push({
      actor: this.maker.participantId,
      delta: -this.funded.collateral,
      operation: spec.id,
      reason: "SPLIT",
      vaultDelta: this.funded.collateral,
    });
    this.emit(spec.id, "MARKET_OPENED");
  }
  async market(id?: string) {
    if (id && id !== this.funded.spec.id) return null;
    let volumeShares = 0;
    let volumeTicks = BigInt(0);
    for (const t of this.trades) {
      volumeShares += t.filled;
      volumeTicks += BigInt(t.costTicks);
    }
    const stats: MarketStats = {
      participants: this.executedOrders.size,
      trades: this.trades.length,
      volumeShares,
      volumeTicks: String(volumeTicks),
    };
    return quote(
      this.funded.spec,
      this.funded.remaining,
      Date.now(),
      this.state,
      this.resolution,
      stats,
    );
  }
  async position(actor: string, id: string) {
    if (id !== this.funded.spec.id) throw new Rejected("UNKNOWN_MARKET");
    return {
      ...(this.positions.get(actor) ?? { YES: 0, NO: 0 }),
      redemption: this.redemptions.get(actor) ?? null,
      orders: (this.executedOrders.get(actor) ?? []).slice(0, 25),
    };
  }
  async buy(actor: string, key: string, input: Buy, now = Date.now()) {
    const b = buySchema.parse(input),
      hash = fingerprint(b);
    const op = actor + ":" + key;
    const old = this.operations.get(op);
    if (old) return replay(old, hash);
    if (this.state !== "OPEN") throw new Rejected("CLOSED");
    if (actor === this.maker.participantId) throw new Rejected("SELF_TRADE");
    const account = this.accounts.get(actor);
    if (!account) throw new Rejected("UNKNOWN_ACCOUNT");
    const balance = BigInt(account.availableTicks);
    const r = execute(
      this.funded.spec,
      this.funded.remaining,
      balance,
      b,
      now,
    );
    if (r.filled) {
      const cost = BigInt(r.costTicks);
      const pos = this.positions.get(actor) ?? { YES: 0, NO: 0 };
      this.funded.remaining[b.outcome] -= r.filled;
      this.makerPositions[b.outcome].reserved -= r.filled;
      pos[b.outcome] += r.filled;
      this.positions.set(actor, pos);
      this.costBasis.set(actor, (this.costBasis.get(actor) ?? BigInt(0)) + cost);
      account.availableTicks = String(balance - cost);
      this.maker.availableTicks = String(
        BigInt(this.maker.availableTicks) + cost,
      );
      this.journal.push(
        {
          actor,
          delta: -cost,
          operation: r.orderId,
          reason: "TRADE",
          vaultDelta: BigInt(0),
        },
        {
          actor: this.maker.participantId,
          delta: cost,
          operation: r.orderId,
          reason: "TRADE",
          vaultDelta: BigInt(0),
        },
      );
      this.trades.push(r);
      const list = this.executedOrders.get(actor) ?? [];
      list.unshift({
        id: r.orderId,
        outcome: r.outcome,
        quantity: r.filled,
        priceTick: r.price!,
        costTicks: r.costTicks,
        createdAt: new Date(now).toISOString(),
      });
      this.executedOrders.set(actor, list);
      this.emit(b.marketId, "TRADE_EXECUTED");
    }
    this.operations.set(op, { hash, result: r });
    return r;
  }
  close(now = Date.now(), force = false) {
    if (this.state !== "OPEN") return false;
    if (!force && now < Date.parse(this.funded.spec.closeAt)) {
      throw new Rejected("NOT_EXPIRED");
    }
    this.funded.remaining.YES = 0;
    this.funded.remaining.NO = 0;
    this.makerPositions.YES.available += this.makerPositions.YES.reserved;
    this.makerPositions.YES.reserved = 0;
    this.makerPositions.NO.available += this.makerPositions.NO.reserved;
    this.makerPositions.NO.reserved = 0;
    this.state = "CLOSED";
    this.closedAt = new Date(now).toISOString();
    const obsAt = this.funded.spec.episode
      ? Date.parse(this.funded.spec.episode.rule.observationTime) +
        this.funded.spec.episode.rule.windowSeconds * 1000
      : Date.parse(this.funded.spec.closeAt) + 60000;
    this.job = {
      ...this.job,
      phase: "verify",
      runAfter: new Date(obsAt).toISOString(),
      leaseToken: null,
      leaseUntil: null,
      attempts: 0,
    };
    this.emit(this.funded.spec.id, "MARKET_CLOSED");
    this.emit(this.funded.spec.id, "RESOLUTION_PENDING");
    return true;
  }
  settle(input: Resolution): Resolution {
    const res = resolutionSchema.parse(input);
    if (this.state === "RESOLVED" || this.state === "CANCELLED") {
      if (this.resolution?.outcome === res.outcome) return this.resolution;
      throw new Rejected("ALREADY_SETTLED");
    }
    if (this.state === "DISPUTED" && res.outcome !== "CANCELLED") {
      throw new Rejected("ALREADY_DISPUTED");
    }
    if (this.state === "OPEN") {
      throw new Rejected("NOT_CLOSED");
    }
    const checked = revalidateRule(this.funded.spec);
    if (res.ruleHash !== checked.ruleHash) {
      throw new Rejected("RULE_HASH_MISMATCH");
    }
    if (!checked.ok && (res.outcome === "YES" || res.outcome === "NO")) {
      throw new Rejected("INVALID_RULE");
    }
    if (res.outcome === "DISPUTED") {
      this.state = "DISPUTED";
      this.resolution = res;
      this.job = {
        ...this.job,
        phase: "disputed",
        leaseToken: null,
        leaseUntil: null,
      };
      this.emit(this.funded.spec.id, "MARKET_RESOLVED", {
        outcome: "DISPUTED",
        testResult: res.evidence.testResult,
      });
      return res;
    }
    if (
      this.funded.remaining.YES !== 0 ||
      this.funded.remaining.NO !== 0 ||
      this.makerPositions.YES.reserved !== 0 ||
      this.makerPositions.NO.reserved !== 0
    ) {
      throw Error("Residual reserves before settlement");
    }
    const holders = new Map<string, { YES: number; NO: number; cost: bigint }>();
    for (const [actor, pos] of this.positions) {
      if (pos.YES > 0 || pos.NO > 0) {
        holders.set(actor, {
          YES: pos.YES,
          NO: pos.NO,
          cost: this.costBasis.get(actor) ?? BigInt(0),
        });
      }
    }
    if (
      this.makerPositions.YES.available > 0 ||
      this.makerPositions.NO.available > 0
    ) {
      holders.set(this.maker.participantId, {
        YES: this.makerPositions.YES.available,
        NO: this.makerPositions.NO.available,
        cost: BigInt(0),
      });
    }
    let totalYes = 0;
    let totalNo = 0;
    let totalPayout = BigInt(0);
    const payouts: [string, { YES: number; NO: number; cost: bigint; payout: bigint }][] =
      [];
    for (const actor of Array.from(holders.keys()).sort()) {
      const h = holders.get(actor)!;
      totalYes += h.YES;
      totalNo += h.NO;
      const payout = computePayoutTicks(res.outcome, h.YES, h.NO);
      totalPayout += payout;
      payouts.push([actor, { ...h, payout }]);
    }
    if (
      totalYes !== this.vault.yesSupply ||
      totalNo !== this.vault.noSupply ||
      totalPayout !== this.vault.collateralTicks
    ) {
      throw Error("Settlement invariant violation");
    }
    const opId = randomUUID();
    const reason = res.outcome === "CANCELLED" ? "CANCELLATION" : "SETTLEMENT";
    for (const [actor, h] of payouts) {
      const acct =
        actor === this.maker.participantId
          ? this.maker
          : this.accounts.get(actor);
      if (!acct) throw Error("Missing settlement account");
      acct.availableTicks = String(BigInt(acct.availableTicks) + h.payout);
      this.journal.push({
        actor,
        delta: h.payout,
        operation: opId,
        reason,
        vaultDelta: -h.payout,
      });
      this.redemptions.set(actor, {
        outcome: res.outcome,
        payoutTicks: String(h.payout),
        yesBurned: h.YES,
        noBurned: h.NO,
        costTicks: String(h.cost),
        settledAt: res.verifiedAt,
      });
      if (actor === this.maker.participantId) {
        this.makerPositions.YES.available = 0;
        this.makerPositions.NO.available = 0;
      } else {
        this.positions.set(actor, { YES: 0, NO: 0 });
      }
    }
    this.vault.collateralTicks = BigInt(0);
    this.vault.yesSupply = 0;
    this.vault.noSupply = 0;
    this.state = res.outcome === "CANCELLED" ? "CANCELLED" : "RESOLVED";
    this.resolution = res;
    this.job = {
      ...this.job,
      phase: res.outcome === "CANCELLED" ? "cancelled" : "settled",
      leaseToken: null,
      leaseUntil: null,
    };
    this.emit(this.funded.spec.id, "MARKET_RESOLVED", {
      outcome: res.outcome,
      testResult: res.evidence.testResult,
    });
    return res;
  }
  cancel(policyReason: CancelPolicy, now = Date.now()): Resolution {
    if (this.state === "RESOLVED") throw new Rejected("ALREADY_SETTLED");
    if (this.state === "CANCELLED" && this.resolution) return this.resolution;
    if (this.state === "OPEN") this.close(now, true);
    return this.settle(
      buildCancellationResolution(this.funded.spec, policyReason, now),
    );
  }
  exportState(): DemoSnapshot {
    return {
      maker: { ...this.maker },
      spec: this.funded.spec,
      state: this.state,
      closedAt: this.closedAt,
      remaining: { ...this.funded.remaining },
      makerPositions: {
        YES: { ...this.makerPositions.YES },
        NO: { ...this.makerPositions.NO },
      },
      vault: {
        collateralTicks: String(this.vault.collateralTicks),
        yesSupply: this.vault.yesSupply,
        noSupply: this.vault.noSupply,
      },
      positions: Array.from(this.positions.entries()).map(([k, v]) => [
        k,
        { ...v },
      ]),
      costBasis: Array.from(this.costBasis.entries()).map(([k, v]) => [
        k,
        String(v),
      ]),
      redemptions: Array.from(this.redemptions.entries()),
      resolution: this.resolution,
      job: { ...this.job },
      journal: this.journal.map((j) => ({
        actor: j.actor,
        delta: String(j.delta),
        operation: j.operation,
        reason: j.reason ?? "TRADE",
        vaultDelta: String(j.vaultDelta ?? BigInt(0)),
      })),
      trades: [...this.trades],
      executedOrders: Array.from(this.executedOrders.entries()).map(
        ([k, v]) => [k, v.map((o) => ({ ...o }))],
      ),
      operations: Array.from(this.operations.entries()),
    };
  }
  static restore(
    snap: DemoSnapshot,
    accounts: Map<string, Account>,
    emit: (
      market: string,
      type: MarketEmitType,
      detail?: { outcome: ResolutionOutcome; testResult: boolean },
    ) => void,
  ): DemoExchange {
    const ex = new DemoExchange(accounts, emit, snap.spec, Date.now(), true);
    ex.maker.participantId = snap.maker.participantId;
    ex.maker.availableTicks = snap.maker.availableTicks;
    ex.maker.reservedTicks = snap.maker.reservedTicks;
    ex.state = snap.state;
    ex.closedAt = snap.closedAt;
    ex.funded.remaining.YES = snap.remaining.YES;
    ex.funded.remaining.NO = snap.remaining.NO;
    ex.makerPositions.YES = { ...snap.makerPositions.YES };
    ex.makerPositions.NO = { ...snap.makerPositions.NO };
    ex.vault.collateralTicks = BigInt(snap.vault.collateralTicks);
    ex.vault.yesSupply = snap.vault.yesSupply;
    ex.vault.noSupply = snap.vault.noSupply;
    for (const [k, v] of snap.positions) ex.positions.set(k, { ...v });
    for (const [k, v] of snap.costBasis) ex.costBasis.set(k, BigInt(v));
    for (const [k, v] of snap.redemptions) ex.redemptions.set(k, { ...v });
    ex.resolution = snap.resolution;
    ex.job = { ...snap.job };
    for (const j of snap.journal) {
      ex.journal.push({
        actor: j.actor,
        delta: BigInt(j.delta),
        operation: j.operation,
        reason: j.reason,
        vaultDelta: BigInt(j.vaultDelta),
      });
    }
    ex.trades.push(...snap.trades);
    for (const [k, v] of snap.executedOrders ?? [])
      ex.executedOrders.set(
        k,
        v.map((o) => ({ ...o })),
      );
    for (const [k, v] of snap.operations) ex.operations.set(k, v);
    return ex;
  }
}

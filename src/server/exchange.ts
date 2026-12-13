import { createHash, randomUUID } from "node:crypto";
import { demo } from "./agents/episode";
import {
  buySchema,
  launchSchema,
  orderSchema,
  resolutionSchema,
  type BookLevel,
  type Buy,
  type CancelPolicy,
  type CancelReceipt,
  type ExecutedOrder,
  type Launch,
  type Market,
  type MarketState,
  type MarketStats,
  type OpenOrder,
  type OrderBook,
  type OrderInput,
  type OutcomeBook,
  type Position,
  type PositionPnl,
  type PublicTrade,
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
  placeOrder(actor: string, key: string, order: OrderInput): Promise<Receipt>;
  cancelOrder(
    actor: string,
    key: string,
    orderId: string,
  ): Promise<CancelReceipt>;
}
export const fingerprint = (value: Buy | OrderInput | Launch | { cancel: string }) =>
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

export interface BookOrderRow {
  outcome: "YES" | "NO";
  side: "BUY" | "SELL";
  limitTick: number;
  remainingQty: number;
}

export function buildOutcomeBook(
  orders: readonly BookOrderRow[],
  outcome: "YES" | "NO",
  open: boolean,
  lastPrice: number | null,
): OutcomeBook {
  const bidMap = new Map<number, { quantity: number; orders: number }>();
  const askMap = new Map<number, { quantity: number; orders: number }>();
  if (open) {
    for (const o of orders) {
      if (o.outcome !== outcome || o.remainingQty <= 0) continue;
      const map = o.side === "BUY" ? bidMap : askMap;
      const cur = map.get(o.limitTick) ?? { quantity: 0, orders: 0 };
      cur.quantity += o.remainingQty;
      cur.orders += 1;
      map.set(o.limitTick, cur);
    }
  }
  const bids: BookLevel[] = Array.from(bidMap.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([price, v]) => ({ price, quantity: v.quantity, orders: v.orders }));
  const asks: BookLevel[] = Array.from(askMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([price, v]) => ({ price, quantity: v.quantity, orders: v.orders }));
  const bestBid = bids[0]
    ? { price: bids[0].price, quantity: bids[0].quantity }
    : null;
  const bestAsk = asks[0]
    ? { price: asks[0].price, quantity: asks[0].quantity }
    : null;
  const spread =
    bestBid && bestAsk ? Math.max(0, bestAsk.price - bestBid.price) : null;
  const bidDepth = bids.reduce((s, l) => s + l.quantity, 0);
  const askDepth = asks.reduce((s, l) => s + l.quantity, 0);
  return {
    bids,
    asks,
    bestBid,
    bestAsk,
    spread,
    lastPrice,
    bidDepth,
    askDepth,
    stale: !open || (!bestBid && !bestAsk),
  };
}

export function buildOrderBook(
  orders: readonly BookOrderRow[],
  open: boolean,
  lastPrices: { YES: number | null; NO: number | null } = {
    YES: null,
    NO: null,
  },
): OrderBook {
  return {
    YES: buildOutcomeBook(orders, "YES", open, lastPrices.YES),
    NO: buildOutcomeBook(orders, "NO", open, lastPrices.NO),
  };
}

export function computePositionPnl(
  yesHeld: number,
  noHeld: number,
  costTicks: bigint,
  realizedTicks: bigint,
  book: OrderBook,
  open: boolean,
): PositionPnl {
  if (yesHeld === 0 && noHeld === 0) {
    return {
      realizedTicks: String(realizedTicks),
      unrealizedTicks: "0",
      markSource: "NONE",
      yesMark: null,
      noMark: null,
    };
  }
  const yesMark =
    open && book.YES.bestBid
      ? book.YES.bestBid.price
      : book.YES.lastPrice;
  const yesSrc =
    open && book.YES.bestBid
      ? "BEST_BID"
      : book.YES.lastPrice !== null
        ? "LAST_TRADE"
        : "UNAVAILABLE";
  const noMark =
    open && book.NO.bestBid ? book.NO.bestBid.price : book.NO.lastPrice;
  const noSrc =
    open && book.NO.bestBid
      ? "BEST_BID"
      : book.NO.lastPrice !== null
        ? "LAST_TRADE"
        : "UNAVAILABLE";
  if ((yesHeld > 0 && yesMark === null) || (noHeld > 0 && noMark === null)) {
    return {
      realizedTicks: String(realizedTicks),
      unrealizedTicks: null,
      markSource: "UNAVAILABLE",
      yesMark,
      noMark,
    };
  }
  const markVal =
    BigInt(yesHeld) * BigInt(yesMark ?? 0) +
    BigInt(noHeld) * BigInt(noMark ?? 0);
  const markSource =
    (yesHeld > 0 && yesSrc === "LAST_TRADE") ||
    (noHeld > 0 && noSrc === "LAST_TRADE")
      ? "LAST_TRADE"
      : "BEST_BID";
  return {
    realizedTicks: String(realizedTicks),
    unrealizedTicks: String(markVal - costTicks),
    markSource,
    yesMark,
    noMark,
  };
}

export function quote(
  m: Launch,
  left: Pick<Position, "YES" | "NO">,
  now: number,
  state: MarketState = "OPEN",
  resolution: Resolution | null = null,
  stats: MarketStats = ZERO_STATS,
  book?: OrderBook,
  recentTrades?: PublicTrade[],
): Market {
  const open = state === "OPEN" && now < Date.parse(m.closeAt);
  const yesAsk = book
    ? open
      ? book.YES.bestAsk
      : null
    : open && left.YES
      ? { price: m.yes, quantity: left.YES }
      : null;
  const noAsk = book
    ? open
      ? book.NO.bestAsk
      : null
    : open && left.NO
      ? { price: m.no, quantity: left.NO }
      : null;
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
    YES: yesAsk,
    NO: noAsk,
    book,
    recentTrades,
    stats,
    resolution,
  };
}

// IOC single-offer helper retained for unit validation and backwards compatibility.
export function execute(
  m: Launch,
  left: Pick<Position, "YES" | "NO">,
  balance: bigint,
  b: Buy | OrderInput,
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
    side: "BUY",
    tif: "IOC",
    filled,
    resting: 0,
    cancelled: b.quantity - filled,
    price: filled ? tick : null,
    costTicks: String(BigInt(tick) * BigInt(filled)),
    reservedTicks: "0",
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
export const ORDER_PLACED_DESCRIPTION = "A resting limit order was placed.";
export const ORDER_CANCELLED_DESCRIPTION =
  "A resting limit order was cancelled.";
export const SENTIMENT_SHIFT_PATTERN =
  /^Market sentiment shifted: (YES|NO) traded at ([1-9]\d?) ticks \((up|down) from ([1-9]\d?)\)\.$/;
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
  type: "MARKET_OPENED" | "TRADE_EXECUTED" | "ORDER_PLACED" | "ORDER_CANCELLED",
): PublicEvent {
  const description =
    type === "MARKET_OPENED"
      ? "A paper market opened."
      : type === "TRADE_EXECUTED"
        ? "A paper order was filled."
        : type === "ORDER_PLACED"
          ? ORDER_PLACED_DESCRIPTION
          : ORDER_CANCELLED_DESCRIPTION;
  return {
    id,
    version: 1,
    type,
    marketRef,
    actorPublicName: null,
    targetBuilding: "exchange",
    occurredAt: new Date().toISOString(),
    description,
  };
}

export function sentimentEvent(
  id: string,
  marketRef: string,
  outcome: "YES" | "NO",
  prevTick: number,
  nextTick: number,
): PublicEvent {
  const dir = nextTick > prevTick ? "up" : "down";
  return {
    id,
    version: 1,
    type: "SENTIMENT_SHIFT",
    marketRef,
    actorPublicName: "Echo",
    targetBuilding: "studio",
    occurredAt: new Date().toISOString(),
    description: `Market sentiment shifted: ${outcome} traded at ${nextTick} ticks (${dir} from ${prevTick}).`,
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

export function replay<T>(old: { hash: string; result: T }, hash: string): T {
  if (old.hash !== hash) throw new Rejected("KEY_CONFLICT");
  return old.result;
}

export type MarketEmitType =
  | "MARKET_OPENED"
  | "ORDER_PLACED"
  | "ORDER_CANCELLED"
  | "TRADE_EXECUTED"
  | "SENTIMENT_SHIFT"
  | "MARKET_CLOSED"
  | "RESOLUTION_PENDING"
  | "MARKET_RESOLVED";

export interface MarketSentimentDetail {
  outcome: "YES" | "NO";
  prevTick: number;
  nextTick: number;
}

export interface SettlementJobState {
  marketId: string;
  dedupeKey: string;
  phase: "close" | "verify" | "settled" | "disputed" | "cancelled";
  runAfter: string;
  leaseToken: string | null;
  leaseUntil: number | null;
  attempts: number;
}

interface InternalBookOrder {
  id: string;
  seq: number;
  actor: string;
  outcome: "YES" | "NO";
  side: "BUY" | "SELL";
  tif: "IOC" | "GTC";
  limitTick: number;
  originalQty: number;
  remainingQty: number;
  reservedTicks: bigint;
  status: "OPEN" | "PARTIAL" | "FILLED" | "CANCELLED";
  createdAt: string;
}

interface SerializedBookOrder extends Omit<InternalBookOrder, "reservedTicks"> {
  reservedTicks: string;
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
  reservedPositions?: [string, { YES: number; NO: number }][];
  costBasis: [string, string][];
  outcomeCostBasis?: [string, { YES: string; NO: string }][];
  realizedPnl?: [string, string][];
  redemptions: [string, Redemption][];
  resolution: Resolution | null;
  job: SettlementJobState;
  journal: {
    actor: string;
    delta: string;
    reservedDelta?: string;
    operation: string;
    reason: string;
    vaultDelta: string;
  }[];
  trades: Receipt[];
  publicTrades?: PublicTrade[];
  bookOrders?: SerializedBookOrder[];
  nextSeq?: number;
  executedOrders?: [string, ExecutedOrder[]][];
  operations: [string, { hash: string; result: Receipt }][];
  cancelOperations?: [string, { hash: string; result: CancelReceipt }][];
}

export class DemoExchange implements Exchange {
  readonly maker: Account = {
    participantId: randomUUID(),
    availableTicks: "100000",
    reservedTicks: "0",
  };
  readonly funded;
  readonly positions = new Map<string, { YES: number; NO: number }>();
  readonly reservedPositions = new Map<string, { YES: number; NO: number }>();
  readonly costBasis = new Map<string, bigint>();
  readonly outcomeCostBasis = new Map<string, { YES: bigint; NO: bigint }>();
  readonly realizedPnl = new Map<string, bigint>();
  readonly redemptions = new Map<string, Redemption>();
  readonly executedOrders = new Map<string, ExecutedOrder[]>();
  readonly publicTrades: PublicTrade[] = [];
  readonly journal: {
    actor: string;
    delta: bigint;
    reservedDelta?: bigint;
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
  private bookOrders: InternalBookOrder[] = [];
  private nextSeq = 1;
  private operations = new Map<string, { hash: string; result: Receipt }>();
  private cancelOperations = new Map<
    string,
    { hash: string; result: CancelReceipt }
  >();

  constructor(
    private accounts: Map<string, Account>,
    private emit: (
      market: string,
      type: MarketEmitType,
      detail?: { outcome: ResolutionOutcome; testResult: boolean },
      sentiment?: MarketSentimentDetail,
    ) => void,
    spec: Launch = demo(randomUUID()),
    now = Date.now(),
    skipInit = false,
    options: { makerBidQty?: number } = {},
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
    const createdAt = new Date(now).toISOString();
    for (const outcome of ["NO", "YES"] as const) {
      this.bookOrders.push({
        id: randomUUID(),
        seq: this.nextSeq++,
        actor: this.maker.participantId,
        outcome,
        side: "SELL",
        tif: "GTC",
        limitTick: outcome === "YES" ? spec.yes : spec.no,
        originalQty: spec.pairs,
        remainingQty: spec.pairs,
        reservedTicks: BigInt(0),
        status: "OPEN",
        createdAt,
      });
    }
    this.journal.push({
      actor: this.maker.participantId,
      delta: -this.funded.collateral,
      reservedDelta: BigInt(0),
      operation: spec.id,
      reason: "SPLIT",
      vaultDelta: this.funded.collateral,
    });
    if (options.makerBidQty && options.makerBidQty > 0) {
      this.quoteMaker(options.makerBidQty, now, true);
    }
    this.emit(spec.id, "MARKET_OPENED");
  }

  private accountOf(actor: string): Account | undefined {
    return actor === this.maker.participantId
      ? this.maker
      : this.accounts.get(actor);
  }

  private getPos(actor: string, outcome: "YES" | "NO") {
    if (actor === this.maker.participantId) {
      return this.makerPositions[outcome];
    }
    const avail = this.positions.get(actor) ?? { YES: 0, NO: 0 };
    const res = this.reservedPositions.get(actor) ?? { YES: 0, NO: 0 };
    return { available: avail[outcome], reserved: res[outcome] };
  }

  private setPos(
    actor: string,
    outcome: "YES" | "NO",
    available: number,
    reserved: number,
  ) {
    if (actor === this.maker.participantId) {
      this.makerPositions[outcome].available = available;
      this.makerPositions[outcome].reserved = reserved;
      this.funded.remaining[outcome] = this.bookOrders
        .filter(
          (o) =>
            o.actor === this.maker.participantId &&
            o.side === "SELL" &&
            o.outcome === outcome &&
            (o.status === "OPEN" || o.status === "PARTIAL"),
        )
        .reduce((s, o) => s + o.remainingQty, 0);
      return;
    }
    const avail = this.positions.get(actor) ?? { YES: 0, NO: 0 };
    avail[outcome] = available;
    this.positions.set(actor, avail);
    const res = this.reservedPositions.get(actor) ?? { YES: 0, NO: 0 };
    res[outcome] = reserved;
    this.reservedPositions.set(actor, res);
  }

  private addCost(actor: string, outcome: "YES" | "NO", delta: bigint) {
    const cur = this.outcomeCostBasis.get(actor) ?? {
      YES: BigInt(0),
      NO: BigInt(0),
    };
    cur[outcome] += delta;
    this.outcomeCostBasis.set(actor, cur);
    this.costBasis.set(actor, cur.YES + cur.NO);
  }

  private lastPrices(): { YES: number | null; NO: number | null } {
    let yes: number | null = null;
    let no: number | null = null;
    for (let i = this.publicTrades.length - 1; i >= 0; i--) {
      const t = this.publicTrades[i];
      if (t.outcome === "YES" && yes === null) yes = t.priceTick;
      if (t.outcome === "NO" && no === null) no = t.priceTick;
      if (yes !== null && no !== null) break;
    }
    return { YES: yes, NO: no };
  }

  quoteMaker(bidQty = 25, now = Date.now(), silent = false) {
    if (this.state !== "OPEN" || now >= Date.parse(this.funded.spec.closeAt)) {
      return 0;
    }
    let placed = 0;
    const createdAt = new Date(now).toISOString();
    for (const outcome of ["YES", "NO"] as const) {
      const hasBid = this.bookOrders.some(
        (o) =>
          o.actor === this.maker.participantId &&
          o.outcome === outcome &&
          o.side === "BUY" &&
          (o.status === "OPEN" || o.status === "PARTIAL"),
      );
      if (hasBid) continue;
      const askPrice =
        outcome === "YES" ? this.funded.spec.yes : this.funded.spec.no;
      const bidPrice = Math.max(1, askPrice - 4);
      const avail = BigInt(this.maker.availableTicks);
      const maxAffordable = Number(avail / BigInt(bidPrice * 4));
      const qty = Math.min(bidQty, maxAffordable);
      if (qty <= 0) continue;
      const reserve = BigInt(qty) * BigInt(bidPrice);
      if (avail < reserve) continue;
      this.maker.availableTicks = String(avail - reserve);
      this.maker.reservedTicks = String(
        BigInt(this.maker.reservedTicks) + reserve,
      );
      const id = randomUUID();
      this.bookOrders.push({
        id,
        seq: this.nextSeq++,
        actor: this.maker.participantId,
        outcome,
        side: "BUY",
        tif: "GTC",
        limitTick: bidPrice,
        originalQty: qty,
        remainingQty: qty,
        reservedTicks: reserve,
        status: "OPEN",
        createdAt,
      });
      this.journal.push({
        actor: this.maker.participantId,
        delta: -reserve,
        reservedDelta: reserve,
        operation: id,
        reason: "RESERVE",
        vaultDelta: BigInt(0),
      });
      placed += 1;
      if (!silent) this.emit(this.funded.spec.id, "ORDER_PLACED");
    }
    return placed;
  }

  async market(id?: string) {
    if (id && id !== this.funded.spec.id) return null;
    const open =
      this.state === "OPEN" && Date.now() < Date.parse(this.funded.spec.closeAt);
    let volumeShares = 0;
    let volumeTicks = BigInt(0);
    for (const t of this.publicTrades) {
      volumeShares += t.quantity;
      volumeTicks += BigInt(t.quantity) * BigInt(t.priceTick);
    }
    const stats: MarketStats = {
      participants: this.executedOrders.size,
      trades: this.publicTrades.length,
      volumeShares,
      volumeTicks: String(volumeTicks),
    };
    const book = buildOrderBook(
      this.bookOrders.filter(
        (o) => o.status === "OPEN" || o.status === "PARTIAL",
      ),
      open,
      this.lastPrices(),
    );
    return quote(
      this.funded.spec,
      this.funded.remaining,
      Date.now(),
      this.state,
      this.resolution,
      stats,
      book,
      this.publicTrades.slice(-20).reverse(),
    );
  }

  async position(actor: string, id: string): Promise<Position> {
    if (id !== this.funded.spec.id) throw new Rejected("UNKNOWN_MARKET");
    const yesPos = this.getPos(actor, "YES");
    const noPos = this.getPos(actor, "NO");
    const open =
      this.state === "OPEN" && Date.now() < Date.parse(this.funded.spec.closeAt);
    const book = buildOrderBook(
      this.bookOrders.filter(
        (o) => o.status === "OPEN" || o.status === "PARTIAL",
      ),
      open,
      this.lastPrices(),
    );
    const openOrders: OpenOrder[] = this.bookOrders
      .filter(
        (o) =>
          o.actor === actor &&
          (o.status === "OPEN" || o.status === "PARTIAL") &&
          o.remainingQty > 0,
      )
      .sort((a, b) => b.seq - a.seq)
      .map((o) => ({
        id: o.id,
        marketId: this.funded.spec.id,
        outcome: o.outcome,
        side: o.side,
        tif: o.tif,
        limitTick: o.limitTick,
        originalQty: o.originalQty,
        remainingQty: o.remainingQty,
        reservedTicks: String(o.reservedTicks),
        status: o.status as "OPEN" | "PARTIAL",
        createdAt: o.createdAt,
      }));
    const cost = this.costBasis.get(actor) ?? BigInt(0);
    const realized = this.realizedPnl.get(actor) ?? BigInt(0);
    const pnl = computePositionPnl(
      yesPos.available + yesPos.reserved,
      noPos.available + noPos.reserved,
      cost,
      realized,
      book,
      open,
    );
    return {
      YES: yesPos.available,
      NO: noPos.available,
      yesReserved: yesPos.reserved,
      noReserved: noPos.reserved,
      redemption: this.redemptions.get(actor) ?? null,
      orders: (this.executedOrders.get(actor) ?? []).slice(0, 25),
      openOrders,
      pnl,
    };
  }

  async buy(actor: string, key: string, input: Buy, now = Date.now()) {
    const b = buySchema.parse(input);
    return this.placeOrder(actor, key, b, now);
  }

  async placeOrder(
    actor: string,
    key: string,
    input: OrderInput,
    now = Date.now(),
  ): Promise<Receipt> {
    const b = orderSchema.parse(input);
    const hash = fingerprint(b);
    const op = actor + ":" + key;
    const old = this.operations.get(op);
    if (old) return replay(old, hash);
    if (
      this.state !== "OPEN" ||
      this.funded.spec.id !== b.marketId ||
      now >= Date.parse(this.funded.spec.closeAt)
    ) {
      throw new Rejected("CLOSED");
    }
    const account = this.accountOf(actor);
    if (!account) throw new Rejected("UNKNOWN_ACCOUNT");

    const oppositeSide = b.side === "BUY" ? "SELL" : "BUY";
    const oppositeAll = this.bookOrders.filter(
      (o) =>
        o.outcome === b.outcome &&
        o.side === oppositeSide &&
        (o.status === "OPEN" || o.status === "PARTIAL") &&
        o.remainingQty > 0,
    );
    const crossing = oppositeAll
      .filter((o) =>
        b.side === "BUY"
          ? o.limitTick <= b.limitTick
          : o.limitTick >= b.limitTick,
      )
      .sort((a, c) =>
        b.side === "BUY"
          ? a.limitTick - c.limitTick || a.seq - c.seq
          : c.limitTick - a.limitTick || a.seq - c.seq,
      );

    // Self-trade prevention: reject any order that would cross the actor's own resting order.
    if (
      crossing.some((o) => o.actor === actor) ||
      (actor === this.maker.participantId && b.side === "BUY" && b.tif === "IOC") ||
      (actor === this.maker.participantId &&
        b.side === "BUY" &&
        oppositeAll.some((o) => o.actor === this.maker.participantId && o.limitTick <= b.limitTick))
    ) {
      throw new Rejected("SELF_TRADE");
    }

    const orderId = randomUUID();
    const createdAt = new Date(now).toISOString();

    // Balance / inventory checks (no leverage, no naked short selling).
    if (b.side === "BUY") {
      const maxCost = BigInt(b.quantity) * BigInt(b.limitTick);
      if (BigInt(account.availableTicks) < maxCost) {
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
        this.operations.set(op, { hash, result: rejectedReceipt });
        return rejectedReceipt;
      }
    } else {
      const sellerPos = this.getPos(actor, b.outcome);
      if (sellerPos.available < b.quantity) {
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
        this.operations.set(op, { hash, result: rejectedReceipt });
        return rejectedReceipt;
      }
    }

    const priorLastPrice = this.lastPrices()[b.outcome];
    let remaining = b.quantity;
    let totalFilled = 0;
    let totalCost = BigInt(0);
    let lastFillPrice: number | null = null;

    for (const counter of crossing) {
      if (remaining <= 0) break;
      const fillQty = Math.min(remaining, counter.remainingQty);
      const tradePrice = counter.limitTick;
      const tradeCost = BigInt(fillQty) * BigInt(tradePrice);
      const buyerId = b.side === "BUY" ? actor : counter.actor;
      const sellerId = b.side === "SELL" ? actor : counter.actor;
      const buyerAcct = this.accountOf(buyerId)!;
      const sellerAcct = this.accountOf(sellerId)!;

      // Transfer credits.
      if (b.side === "BUY") {
        // Incoming buyer pays from available_ticks.
        buyerAcct.availableTicks = String(
          BigInt(buyerAcct.availableTicks) - tradeCost,
        );
        this.journal.push({
          actor: buyerId,
          delta: -tradeCost,
          reservedDelta: BigInt(0),
          operation: orderId,
          reason: "TRADE",
          vaultDelta: BigInt(0),
        });
      } else {
        // Resting buyer pays from reserved_ticks (counter.limitTick === tradePrice).
        const releaseReserve = BigInt(fillQty) * BigInt(counter.limitTick);
        const refund = releaseReserve - tradeCost;
        buyerAcct.reservedTicks = String(
          BigInt(buyerAcct.reservedTicks) - releaseReserve,
        );
        if (refund > BigInt(0)) {
          buyerAcct.availableTicks = String(
            BigInt(buyerAcct.availableTicks) + refund,
          );
        }
        counter.reservedTicks -= releaseReserve;
        this.journal.push({
          actor: buyerId,
          delta: refund,
          reservedDelta: -releaseReserve,
          operation: orderId,
          reason: "TRADE",
          vaultDelta: BigInt(0),
        });
      }
      sellerAcct.availableTicks = String(
        BigInt(sellerAcct.availableTicks) + tradeCost,
      );
      this.journal.push({
        actor: sellerId,
        delta: tradeCost,
        reservedDelta: BigInt(0),
        operation: orderId,
        reason: "TRADE",
        vaultDelta: BigInt(0),
      });

      // Update resting order remaining qty BEFORE position sync so funded.remaining stays accurate.
      counter.remainingQty -= fillQty;
      counter.status = counter.remainingQty === 0 ? "FILLED" : "PARTIAL";

      // Update seller position, proportional cost basis & realized P&L.
      const sellerPos = this.getPos(sellerId, b.outcome);
      const heldBefore = sellerPos.available + sellerPos.reserved;
      const sellerBasisMap = this.outcomeCostBasis.get(sellerId) ?? {
        YES: BigInt(0),
        NO: BigInt(0),
      };
      const outcomeCostBefore = sellerBasisMap[b.outcome];
      const basisRemoved =
        heldBefore > 0
          ? (outcomeCostBefore * BigInt(fillQty)) / BigInt(heldBefore)
          : BigInt(0);
      if (b.side === "SELL") {
        this.setPos(
          sellerId,
          b.outcome,
          sellerPos.available - fillQty,
          sellerPos.reserved,
        );
      } else {
        this.setPos(
          sellerId,
          b.outcome,
          sellerPos.available,
          sellerPos.reserved - fillQty,
        );
      }
      if (sellerId !== this.maker.participantId) {
        this.addCost(sellerId, b.outcome, -basisRemoved);
        this.realizedPnl.set(
          sellerId,
          (this.realizedPnl.get(sellerId) ?? BigInt(0)) +
            (tradeCost - basisRemoved),
        );
      }

      // Update buyer position & cost basis.
      const buyerPos = this.getPos(buyerId, b.outcome);
      this.setPos(
        buyerId,
        b.outcome,
        buyerPos.available + fillQty,
        buyerPos.reserved,
      );
      if (buyerId !== this.maker.participantId) {
        this.addCost(buyerId, b.outcome, tradeCost);
      }

      // Record public trade & per-actor private executed order records.
      const tradeId = String(this.publicTrades.length + 1);
      this.publicTrades.push({
        id: tradeId,
        outcome: b.outcome,
        priceTick: tradePrice,
        quantity: fillQty,
        createdAt,
      });
      for (const participant of [buyerId, sellerId]) {
        if (participant === this.maker.participantId) continue;
        const list = this.executedOrders.get(participant) ?? [];
        list.unshift({
          id: participant === actor ? orderId : counter.id,
          outcome: b.outcome,
          quantity: fillQty,
          priceTick: tradePrice,
          costTicks: String(tradeCost),
          createdAt,
        });
        this.executedOrders.set(participant, list);
      }

      remaining -= fillQty;
      totalFilled += fillQty;
      totalCost += tradeCost;
      lastFillPrice = tradePrice;
    }

    let resting = 0;
    let reservedForOrder = BigInt(0);
    if (remaining > 0 && b.tif === "GTC") {
      resting = remaining;
      if (b.side === "BUY") {
        reservedForOrder = BigInt(remaining) * BigInt(b.limitTick);
        account.availableTicks = String(
          BigInt(account.availableTicks) - reservedForOrder,
        );
        account.reservedTicks = String(
          BigInt(account.reservedTicks) + reservedForOrder,
        );
        this.journal.push({
          actor,
          delta: -reservedForOrder,
          reservedDelta: reservedForOrder,
          operation: orderId,
          reason: "RESERVE",
          vaultDelta: BigInt(0),
        });
      } else {
        const p = this.getPos(actor, b.outcome);
        this.setPos(actor, b.outcome, p.available - remaining, p.reserved + remaining);
      }
      this.bookOrders.push({
        id: orderId,
        seq: this.nextSeq++,
        actor,
        outcome: b.outcome,
        side: b.side,
        tif: "GTC",
        limitTick: b.limitTick,
        originalQty: b.quantity,
        remainingQty: remaining,
        reservedTicks: reservedForOrder,
        status: totalFilled > 0 ? "PARTIAL" : "OPEN",
        createdAt,
      });
    }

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

    if (totalFilled > 0) {
      this.trades.push(receipt);
      this.emit(b.marketId, "TRADE_EXECUTED");
      if (
        priorLastPrice !== null &&
        lastFillPrice !== null &&
        Math.abs(lastFillPrice - priorLastPrice) >= 3
      ) {
        this.emit(b.marketId, "SENTIMENT_SHIFT", undefined, {
          outcome: b.outcome,
          prevTick: priorLastPrice,
          nextTick: lastFillPrice,
        });
      }
    } else if (resting > 0) {
      this.emit(b.marketId, "ORDER_PLACED");
    }

    this.operations.set(op, { hash, result: receipt });
    return receipt;
  }

  async cancelOrder(
    actor: string,
    key: string,
    orderId: string,
  ): Promise<CancelReceipt> {
    const hash = fingerprint({ cancel: orderId });
    const op = actor + ":" + key;
    const old = this.cancelOperations.get(op);
    if (old) return replay(old, hash);

    const order = this.bookOrders.find(
      (o) => o.id === orderId && o.actor === actor,
    );
    if (!order) throw new Rejected("UNKNOWN_ORDER");
    if (order.status === "FILLED") throw new Rejected("ALREADY_FILLED");
    if (order.status === "CANCELLED") {
      const res: CancelReceipt = {
        orderId,
        status: "CANCELLED",
        cancelledQty: 0,
        refundedTicks: "0",
        releasedShares: 0,
      };
      this.cancelOperations.set(op, { hash, result: res });
      return res;
    }

    const cancelledQty = order.remainingQty;
    let refunded = BigInt(0);
    let releasedShares = 0;

    if (order.side === "BUY") {
      refunded = order.reservedTicks;
      const acct = this.accountOf(actor)!;
      acct.reservedTicks = String(BigInt(acct.reservedTicks) - refunded);
      acct.availableTicks = String(BigInt(acct.availableTicks) + refunded);
      this.journal.push({
        actor,
        delta: refunded,
        reservedDelta: -refunded,
        operation: randomUUID(),
        reason: "CANCEL_REFUND",
        vaultDelta: BigInt(0),
      });
    } else {
      releasedShares = cancelledQty;
      const p = this.getPos(actor, order.outcome);
      order.remainingQty = 0;
      order.status = "CANCELLED";
      this.setPos(
        actor,
        order.outcome,
        p.available + cancelledQty,
        p.reserved - cancelledQty,
      );
    }
    order.remainingQty = 0;
    order.reservedTicks = BigInt(0);
    order.status = "CANCELLED";

    const receipt: CancelReceipt = {
      orderId,
      status: "CANCELLED",
      cancelledQty,
      refundedTicks: String(refunded),
      releasedShares,
    };
    this.cancelOperations.set(op, { hash, result: receipt });
    this.emit(this.funded.spec.id, "ORDER_CANCELLED");
    return receipt;
  }

  close(now = Date.now(), force = false) {
    if (this.state !== "OPEN") return false;
    if (!force && now < Date.parse(this.funded.spec.closeAt)) {
      throw new Rejected("NOT_EXPIRED");
    }
    // Cancel ALL outstanding resting BUY and SELL orders across ALL participants before settlement.
    for (const order of this.bookOrders) {
      if (order.status !== "OPEN" && order.status !== "PARTIAL") continue;
      if (order.side === "BUY" && order.reservedTicks > BigInt(0)) {
        const acct = this.accountOf(order.actor)!;
        const refund = order.reservedTicks;
        acct.reservedTicks = String(BigInt(acct.reservedTicks) - refund);
        acct.availableTicks = String(BigInt(acct.availableTicks) + refund);
        this.journal.push({
          actor: order.actor,
          delta: refund,
          reservedDelta: -refund,
          operation: randomUUID(),
          reason: "CLOSE_REFUND",
          vaultDelta: BigInt(0),
        });
      } else if (order.side === "SELL" && order.remainingQty > 0) {
        const p = this.getPos(order.actor, order.outcome);
        const rel = order.remainingQty;
        order.remainingQty = 0;
        order.status = "CANCELLED";
        this.setPos(order.actor, order.outcome, p.available + rel, p.reserved - rel);
      }
      order.remainingQty = 0;
      order.reservedTicks = BigInt(0);
      order.status = "CANCELLED";
    }
    this.funded.remaining.YES = 0;
    this.funded.remaining.NO = 0;
    if (this.makerPositions.YES.reserved > 0) {
      this.makerPositions.YES.available += this.makerPositions.YES.reserved;
      this.makerPositions.YES.reserved = 0;
    }
    if (this.makerPositions.NO.reserved > 0) {
      this.makerPositions.NO.available += this.makerPositions.NO.reserved;
      this.makerPositions.NO.reserved = 0;
    }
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
      this.makerPositions.NO.reserved !== 0 ||
      this.bookOrders.some((o) => o.remainingQty > 0)
    ) {
      throw Error("Residual reserves before settlement");
    }
    for (const r of this.reservedPositions.values()) {
      if (r.YES !== 0 || r.NO !== 0) {
        throw Error("Residual participant share reserves before settlement");
      }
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
    const payouts: [
      string,
      { YES: number; NO: number; cost: bigint; payout: bigint },
    ][] = [];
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
      const acct = this.accountOf(actor);
      if (!acct) throw Error("Missing settlement account");
      acct.availableTicks = String(BigInt(acct.availableTicks) + h.payout);
      this.journal.push({
        actor,
        delta: h.payout,
        reservedDelta: BigInt(0),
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
        this.realizedPnl.set(
          actor,
          (this.realizedPnl.get(actor) ?? BigInt(0)) + (h.payout - h.cost),
        );
        this.outcomeCostBasis.set(actor, { YES: BigInt(0), NO: BigInt(0) });
        this.costBasis.set(actor, BigInt(0));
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
      reservedPositions: Array.from(this.reservedPositions.entries()).map(
        ([k, v]) => [k, { ...v }],
      ),
      costBasis: Array.from(this.costBasis.entries()).map(([k, v]) => [
        k,
        String(v),
      ]),
      outcomeCostBasis: Array.from(this.outcomeCostBasis.entries()).map(
        ([k, v]) => [k, { YES: String(v.YES), NO: String(v.NO) }],
      ),
      realizedPnl: Array.from(this.realizedPnl.entries()).map(([k, v]) => [
        k,
        String(v),
      ]),
      redemptions: Array.from(this.redemptions.entries()),
      resolution: this.resolution,
      job: { ...this.job },
      journal: this.journal.map((j) => ({
        actor: j.actor,
        delta: String(j.delta),
        reservedDelta: String(j.reservedDelta ?? BigInt(0)),
        operation: j.operation,
        reason: j.reason ?? "TRADE",
        vaultDelta: String(j.vaultDelta ?? BigInt(0)),
      })),
      trades: [...this.trades],
      publicTrades: [...this.publicTrades],
      bookOrders: this.bookOrders.map((o) => ({
        ...o,
        reservedTicks: String(o.reservedTicks),
      })),
      nextSeq: this.nextSeq,
      executedOrders: Array.from(this.executedOrders.entries()).map(
        ([k, v]) => [k, v.map((o) => ({ ...o }))],
      ),
      operations: Array.from(this.operations.entries()),
      cancelOperations: Array.from(this.cancelOperations.entries()),
    };
  }

  static restore(
    snap: DemoSnapshot,
    accounts: Map<string, Account>,
    emit: (
      market: string,
      type: MarketEmitType,
      detail?: { outcome: ResolutionOutcome; testResult: boolean },
      sentiment?: MarketSentimentDetail,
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
    for (const [k, v] of snap.reservedPositions ?? [])
      ex.reservedPositions.set(k, { ...v });
    for (const [k, v] of snap.costBasis) ex.costBasis.set(k, BigInt(v));
    for (const [k, v] of snap.outcomeCostBasis ?? [])
      ex.outcomeCostBasis.set(k, { YES: BigInt(v.YES), NO: BigInt(v.NO) });
    for (const [k, v] of snap.realizedPnl ?? [])
      ex.realizedPnl.set(k, BigInt(v));
    for (const [k, v] of snap.redemptions) ex.redemptions.set(k, { ...v });
    ex.resolution = snap.resolution;
    ex.job = { ...snap.job };
    for (const j of snap.journal) {
      ex.journal.push({
        actor: j.actor,
        delta: BigInt(j.delta),
        reservedDelta: BigInt(j.reservedDelta ?? "0"),
        operation: j.operation,
        reason: j.reason,
        vaultDelta: BigInt(j.vaultDelta),
      });
    }
    ex.trades.push(...snap.trades);
    ex.publicTrades.push(...(snap.publicTrades ?? []));
    ex.bookOrders = (snap.bookOrders ?? []).map((o) => ({
      ...o,
      reservedTicks: BigInt(o.reservedTicks),
    }));
    ex.nextSeq = snap.nextSeq ?? ex.bookOrders.length + 1;
    for (const [k, v] of snap.executedOrders ?? [])
      ex.executedOrders.set(
        k,
        v.map((o) => ({ ...o })),
      );
    for (const [k, v] of snap.operations) ex.operations.set(k, v);
    for (const [k, v] of snap.cancelOperations ?? [])
      ex.cancelOperations.set(k, v);
    return ex;
  }
}

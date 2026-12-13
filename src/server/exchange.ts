import { createHash, randomUUID } from "node:crypto";
import {demo} from "./agents/episode";
import {
  buySchema,
  launchSchema,
  type Buy,
  type Launch,
  type Receipt,
  type Position,
  type Market,
} from "../shared/market";
import type { Account, PublicEvent } from "../shared/contracts";

export class Rejected extends Error {}
export interface Exchange {
  market(): Promise<Market>;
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
export function quote(m: Launch, left: Position, now: number): Market {
  const open = now < Date.parse(m.closeAt);
  return {
    id: m.id,
    question: m.question,
    fixture: m.fixture,
    closeAt: m.closeAt,
    episode:m.episode && {...m.episode,Bull:{...m.episode.Bull,buy:null},Bear:{...m.episode.Bear,buy:null}},
    observationAt:m.episode?.rule.observationTime ?? null,
    open,
    YES: open && left.YES ? { price: m.yes, quantity: left.YES } : null,
    NO: open && left.NO ? { price: m.no, quantity: left.NO } : null,
  };
}
// IOC has no resting buyer balance. Check the full cap, then debit only the execution.
export function execute(
  m: Launch,
  left: Position,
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
export function replay(old: { hash: string; result: Receipt }, hash: string) {
  if (old.hash !== hash) throw new Rejected("KEY_CONFLICT");
  return old.result;
}

export class DemoExchange implements Exchange {
  readonly maker: Account = {
    participantId: randomUUID(),
    availableTicks: "100000",
    reservedTicks: "0",
  };
  readonly funded;
  readonly positions = new Map<string, Position>();
  readonly journal: { actor: string; delta: bigint; operation: string }[] = [];
  readonly trades: Receipt[] = [];
  private operations = new Map<string, { hash: string; result: Receipt }>();
  constructor(
    private accounts: Map<string, Account>,
    private emit: (
      market: string,
      type: "MARKET_OPENED" | "TRADE_EXECUTED",
    ) => void,
    spec: Launch = demo(randomUUID()),
  ) {
    if (!spec.fixture) throw new Rejected("FIXTURE_ONLY");
    this.funded = fund(spec, BigInt(this.maker.availableTicks), Date.now());
    this.maker.availableTicks = String(
      BigInt(this.maker.availableTicks) - this.funded.collateral,
    );
    this.journal.push({
      actor: this.maker.participantId,
      delta: -this.funded.collateral,
      operation: spec.id,
    });
    this.emit(spec.id, "MARKET_OPENED");
  }
  async market() {
    return quote(this.funded.spec, this.funded.remaining, Date.now());
  }
  async position(actor: string, id: string) {
    if (id !== this.funded.spec.id) throw new Rejected("UNKNOWN_MARKET");
    return { ...(this.positions.get(actor) ?? { YES: 0, NO: 0 }) };
  }
  async buy(actor: string, key: string, input: Buy) {
    const b = buySchema.parse(input);
    const op = actor + ":" + key,
      hash = fingerprint(b);
    const old = this.operations.get(op);
    if (old) return replay(old, hash);
    if (actor === this.maker.participantId) throw new Rejected("SELF_TRADE");
    const account = this.accounts.get(actor);
    if (!account) throw new Rejected("UNKNOWN_ACCOUNT");
    const balance = BigInt(account.availableTicks);
    const r = execute(
      this.funded.spec,
      this.funded.remaining,
      balance,
      b,
      Date.now(),
    );
    if (r.filled) {
      const cost = BigInt(r.costTicks);
      const pos = this.positions.get(actor) ?? { YES: 0, NO: 0 };
      this.funded.remaining[b.outcome] -= r.filled;
      pos[b.outcome] += r.filled;
      this.positions.set(actor, pos);
      account.availableTicks = String(balance - cost);
      this.maker.availableTicks = String(
        BigInt(this.maker.availableTicks) + cost,
      );
      this.journal.push(
        { actor, delta: -cost, operation: r.orderId },
        { actor: this.maker.participantId, delta: cost, operation: r.orderId },
      );
      this.trades.push(r);
      this.emit(b.marketId, "TRADE_EXECUTED");
    }
    this.operations.set(op, { hash, result: r });
    return r;
  }
}

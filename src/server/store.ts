import { randomUUID } from "node:crypto";
import {
  ALLOWED_RESOLVED_DESCRIPTIONS,
  DemoExchange,
  SENTIMENT_SHIFT_PATTERN,
  marketEvent,
  sentimentEvent,
  settlementEvent,
} from "./exchange";
import { steps, decisionEvent } from "./agents/events";
import { roles } from "./agents/episode";
import { safeNewTvWatchUrl } from "./broadcast/newtv";
import {
  agentPublicStatusSchema,
  citizens,
  eventSchema,
  worldSchema,
  type Account,
  type AgentStatus,
  type PublicEvent,
  type RuntimeState,
} from "../shared/contracts";

export interface Store {
  mode: "fixture" | "live";
  me(hash: string): Promise<Account | undefined>;
  join(
    hash: string,
    signup: string,
    expires: number,
  ): Promise<Account | undefined>;
  recent(limit: number): Promise<{ cursor: string; events: PublicEvent[] }>;
  telemetry?(): Promise<{
    runtimeState: RuntimeState;
    agentStatuses: AgentStatus[];
    broadcastWatchUrl: string | null;
  }>;
  ready(): Promise<boolean>;
}

export function joined(id: string): PublicEvent {
  return {
    version: 1,
    id,
    type: "VISITOR_JOINED",
    occurredAt: new Date().toISOString(),
    actorPublicName: null,
    targetBuilding: null,
    marketRef: null,
    description: "A visitor joined the village.",
  };
}

// Reconstruct public events without database text.
export function publicEvent(row: PublicEvent) {
  const role = roles.find(
    (r) => steps[r][0] === row.type && steps[r][1] === row.actorPublicName,
  );
  if (role && row.version === 1 && row.marketRef)
    return eventSchema.parse({
      ...decisionEvent(role, row.id, row.marketRef),
      occurredAt: row.occurredAt,
    });
  if (
    row.version === 1 &&
    row.marketRef &&
    (row.type === "MARKET_OPENED" ||
      row.type === "ORDER_PLACED" ||
      row.type === "ORDER_CANCELLED" ||
      row.type === "TRADE_EXECUTED")
  )
    return eventSchema.parse({
      ...marketEvent(row.id, row.marketRef, row.type),
      occurredAt: row.occurredAt,
    });
  if (
    row.version === 1 &&
    row.marketRef &&
    row.type === "SENTIMENT_SHIFT" &&
    SENTIMENT_SHIFT_PATTERN.test(row.description)
  )
    return eventSchema.parse({
      version: 1,
      id: row.id,
      type: "SENTIMENT_SHIFT",
      marketRef: row.marketRef,
      actorPublicName: "Echo",
      targetBuilding: "studio",
      occurredAt: row.occurredAt,
      description: row.description,
    });
  if (
    row.version === 1 &&
    row.marketRef &&
    (row.type === "MARKET_CLOSED" || row.type === "RESOLUTION_PENDING")
  )
    return eventSchema.parse({
      ...settlementEvent(row.id, row.marketRef, row.type),
      occurredAt: row.occurredAt,
    });
  if (
    row.version === 1 &&
    row.marketRef &&
    row.type === "MARKET_RESOLVED" &&
    ALLOWED_RESOLVED_DESCRIPTIONS.has(row.description)
  )
    return eventSchema.parse({
      version: 1,
      id: row.id,
      type: "MARKET_RESOLVED",
      marketRef: row.marketRef,
      actorPublicName: "Oracle",
      targetBuilding: "observatory",
      occurredAt: row.occurredAt,
      description: row.description,
    });
  if (row.type !== "VISITOR_JOINED" || row.version !== 1)
    throw Error("Unexpected event");
  return eventSchema.parse({ ...joined(row.id), occurredAt: row.occurredAt });
}

export function defaultAgentStatuses(
  events: readonly PublicEvent[],
): AgentStatus[] {
  const lastByActor = new Map<string, PublicEvent>();
  for (const ev of events) {
    if (ev.actorPublicName) lastByActor.set(ev.actorPublicName, ev);
    if (ev.type === "MARKET_OPENED" || ev.type === "TRADE_EXECUTED") {
      lastByActor.set("Maker", ev);
    }
  }
  return citizens.map((name) => {
    if (name === "Sentinel") {
      return { name, enabled: false, status: "inactive", lastActionAt: null };
    }
    const ev = lastByActor.get(name);
    const derived =
      !ev
        ? "idle"
        : ev.type === "NEWS_DISCOVERED"
          ? "scanning"
          : ev.type === "RESEARCH_DONE"
            ? "researching"
            : ev.type === "PROPOSAL_CREATED"
              ? "proposing"
              : ev.type === "REVIEWED"
                ? "reviewing"
                : ev.type === "FORECAST_RECORDED"
                  ? "forecasted"
                  : ev.type === "MARKET_OPENED" || ev.type === "TRADE_EXECUTED"
                    ? "quoting"
                    : ev.type === "RESOLUTION_PENDING"
                      ? "verifying"
                      : "narrating";
    return {
      name,
      enabled: true,
      status: agentPublicStatusSchema.parse(derived),
      lastActionAt: ev?.occurredAt ?? null,
    };
  });
}

export async function snapshot(store: Store, connectedViewers = 0) {
  const { cursor, events } = await store.recent(20);
  const safeEvents = events.map(publicEvent);
  const meta = store.telemetry
    ? await store.telemetry()
    : {
        runtimeState: (store.mode === "fixture"
          ? "fixture"
          : "offline") as RuntimeState,
        agentStatuses: defaultAgentStatuses(safeEvents),
        broadcastWatchUrl: safeNewTvWatchUrl(process.env.NEWTV_WATCH_URL),
      };
  return worldSchema.parse({
    mode: store.mode,
    runtimeState: meta.runtimeState,
    connectedViewers: Math.max(0, Math.trunc(connectedViewers)),
    broadcastWatchUrl: meta.broadcastWatchUrl,
    citizens,
    agentStatuses: meta.agentStatuses,
    cursor,
    events: safeEvents,
  });
}

export class Fixture implements Store {
  private accounts = new Map<string, Account>();
  launchDemo() {
    return new DemoExchange(
      this.accounts,
      (market, type, detail, sentiment) => {
        if (type === "MARKET_OPENED") {
          for (const role of roles) {
            this.events.push(decisionEvent(role, String(++this.cursor), market));
          }
          this.events.push(marketEvent(String(++this.cursor), market, type));
        } else if (
          type === "TRADE_EXECUTED" ||
          type === "ORDER_PLACED" ||
          type === "ORDER_CANCELLED"
        ) {
          this.events.push(marketEvent(String(++this.cursor), market, type));
        } else if (type === "SENTIMENT_SHIFT" && sentiment) {
          this.events.push(
            sentimentEvent(
              String(++this.cursor),
              market,
              sentiment.outcome,
              sentiment.prevTick,
              sentiment.nextTick,
            ),
          );
        } else if (
          type === "MARKET_CLOSED" ||
          type === "RESOLUTION_PENDING" ||
          type === "MARKET_RESOLVED"
        ) {
          this.events.push(
            settlementEvent(String(++this.cursor), market, type, detail),
          );
        }
        while (this.events.length > 100) this.events.shift();
      },
      undefined,
      Date.now(),
      false,
      { makerBidQty: 25 },
    );
  }
  readonly mode = "fixture";
  private sessions = new Map<string, { account: Account; expires: number }>();
  private signups = new Map<string, string>();
  private events: PublicEvent[] = [];
  private cursor = BigInt(0);
  async ready() {
    return true;
  }
  async me(hash: string) {
    const session = this.sessions.get(hash);
    return session && session.expires > Date.now()
      ? session.account
      : undefined;
  }
  async join(hash: string, signup: string, expires: number) {
    if (this.signups.has(signup))
      return this.signups.get(signup) === hash ? this.me(hash) : undefined;
    if (this.sessions.has(hash)) return this.me(hash);
    if (this.sessions.size >= 10000) throw Error("Fixture full");
    const account = {
      participantId: randomUUID(),
      availableTicks: "100000",
      reservedTicks: "0",
    };
    this.sessions.set(hash, { account, expires });
    this.accounts.set(account.participantId, account);
    this.signups.set(signup, hash);
    this.events.push(joined(String(++this.cursor)));
    if (this.events.length > 100) this.events.shift();
    return account;
  }
  async recent(limit: number) {
    return { cursor: String(this.cursor), events: this.events.slice(-limit) };
  }
}

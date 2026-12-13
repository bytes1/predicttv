"use client";
import { useEffect, useState, useRef } from "react";
import { ExternalLink, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { get } from "@/lib/village";
import { csrfSchema } from "@/shared/contracts";
import type { Episode } from "@/shared/episode";
import {
  cancelReceiptSchema,
  marketSchema,
  positionSchema,
  receiptSchema,
  type EvidenceReason,
  type Market,
  type OpenOrder,
  type OutcomeBook,
  type Position,
  type PublicTrade,
  type Resolution,
} from "@/shared/market";

function formatCredits(ticksValue: string) {
  const neg = ticksValue.startsWith("-");
  const n = BigInt(neg ? ticksValue.slice(1) : ticksValue);
  const whole = n / BigInt(100);
  const frac = String(n % BigInt(100)).padStart(2, "0");
  return (neg ? "-" : "") + whole.toLocaleString("en-US") + "." + frac;
}

function formatSignedCredits(ticksValue: string) {
  const n = BigInt(ticksValue);
  const prefix = n > BigInt(0) ? "+" : "";
  return prefix + formatCredits(ticksValue);
}

function formatCountdown(targetIso: string, nowMs: number) {
  const diff = Math.max(0, Math.floor((Date.parse(targetIso) - nowMs) / 1000));
  const hrs = Math.floor(diff / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  const secs = diff % 60;
  const pad = (v: number) => String(v).padStart(2, "0");
  return hrs > 0
    ? `${hrs}h ${pad(mins)}m ${pad(secs)}s`
    : `${pad(mins)}m ${pad(secs)}s`;
}

const reasonCopy: Record<EvidenceReason, string> = {
  OBSERVED_AT_OR_ABOVE: "Completed observation met or exceeded the threshold.",
  OBSERVED_BELOW: "Completed observation stayed below the threshold.",
  MISSING_DATA: "Official observation data was missing at the rule timestamp.",
  STALE_EVIDENCE: "Feed data was stale or retrieved before window completion.",
  CONTRADICTORY_EVIDENCE:
    "Official feeds conflicted on satellite, timestamp, or flux value.",
  RULE_MISMATCH: "Immutable rule revalidation failed.",
  AUTHORIZED_CANCELLATION:
    "Authorized operator cancellation under published policy.",
};

function SettlementSummary({
  market,
  resolution,
}: {
  market: NonNullable<Market>;
  resolution: Resolution | null;
}) {
  if (market.state === "OPEN") return null;
  if (!resolution) {
    return (
      <section className="settlement" aria-label="Settlement status">
        <span className="settlement-badge" data-verified="false">
          {market.fixture
            ? "SIMULATED TEST RESULT — NOT A VERIFIED OBSERVATION"
            : "AWAITING COMPLETED OBSERVATION"}
        </span>
        <strong>Market closed · Remaining offers cancelled</strong>
        <div>
          Orders stopped at {market.closeAt}. Oracle verifies the completed
          observation after the one-minute window closes.
        </div>
      </section>
    );
  }
  const ev = resolution.evidence;
  const badge = ev.verified
    ? "VERIFIED OBSERVATION · NOAA SWPC"
    : ev.testResult
      ? "SIMULATED TEST RESULT — NOT A VERIFIED OBSERVATION"
      : resolution.verifierType === "POLICY_CANCELLATION"
        ? "AUTHORIZED POLICY CANCELLATION"
        : "UNVERIFIED · OBSERVATION DISPUTED";
  const headline =
    resolution.outcome === "YES" || resolution.outcome === "NO"
      ? "Resolved " + resolution.outcome + " · 100 ticks per winning share"
      : resolution.outcome === "CANCELLED"
        ? "Cancelled · 50 ticks per YES and NO share"
        : "Disputed · No automatic settlement";
  return (
    <section className="settlement" aria-label="Settlement outcome">
      <span className="settlement-badge" data-verified={String(ev.verified)}>
        {badge}
      </span>
      <strong>{headline}</strong>
      <div>{reasonCopy[ev.reason]}</div>
      {ev.observedValue !== null && (
        <div>
          Observed · {ev.observedValue} {ev.unit}
          {ev.observedRaw && ev.observedRaw !== String(ev.observedValue)
            ? " (exact " + ev.observedRaw + " " + ev.unit + ")"
            : ""}{" "}
          vs {ev.comparison} {ev.threshold} {ev.unit}
        </div>
      )}
      <div>
        Observation · {ev.observationTime}
        {ev.satellite ? " · GOES " + ev.satellite : ""}
      </div>
      <div>
        Verified · {resolution.verifiedAt} · Rule {resolution.ruleHash.slice(0, 12)}
      </div>
      {ev.policyReason && <div>Policy · {ev.policyReason}</div>}
      {ev.sourceUrl ? (
        <a href={ev.sourceUrl} target="_blank" rel="noopener noreferrer">
          Official NOAA observation history ↗
        </a>
      ) : (
        <small>Fixture simulation evidence only — not live NOAA data.</small>
      )}
    </section>
  );
}

function Forecasts({ episode: e, id }: { episode: Episode; id: string }) {
  const href = e.source.url ?? "/api/markets/" + id;
  const reason = {
    momentum: "The recent trend may continue.",
    reversion: "Flux may return toward its recent average.",
    uncertain: "The sample gives little direction.",
  };
  return (
    <section className="forecast">
      <div className="research">
        <a href={href} target="_blank" rel="noopener noreferrer">
          {e.source.url
            ? "NOAA SWPC · GOES " + e.source.satellite
            : "Simulated GOES readings"}{" "}
          ↗
        </a>
        <div>{e.summary}</div>
        <small>Scout selected · Forge proposed · Athena approved</small>
      </div>
      {(["Bull", "Bear"] as const).map((name) => {
        const f = e[name];
        return (
          <article key={name}>
            <b>{name}</b>
            <strong>
              {f.probability === null ? "Abstained" : f.probability + "% YES"}
            </strong>
            <div>
              {reason[f.reason]}{" "}
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={name + " evidence"}
              >
                [1]
              </a>
            </div>
          </article>
        );
      })}
      <details>
        <summary>Evidence &amp; resolution rule</summary>
        <div>
          {e.rule.metric} · {e.rule.comparison} {e.rule.threshold} {e.rule.unit}
          , {e.rule.precision}.
        </div>
        <div>Source time · {e.source.publishedAt}</div>
        <div>Retrieved · {e.source.retrievedAt}</div>
        <div>
          Observation · {e.rule.observationTime} · one minute. Dispute missing
          evidence.
        </div>
        <div>
          Cancellation policy · Authorized cancellation pays 50 ticks per YES
          and NO share when evidence cannot be verified.
        </div>
        {e.rule.url ? (
          <a href={e.rule.url} target="_blank" rel="noopener noreferrer">
            NOAA observation history ↗
          </a>
        ) : (
          "Simulated fixture rule — test results are labeled as simulations."
        )}
      </details>
    </section>
  );
}

function PriceChart({
  trades,
  outcome,
}: {
  trades: readonly PublicTrade[];
  outcome: "YES" | "NO";
}) {
  const series = trades
    .filter((t) => t.outcome === outcome)
    .slice()
    .reverse();
  if (!series.length) {
    return (
      <div className="chart-empty">
        No actual {outcome} trades yet. Price history plots executed fills only.
      </div>
    );
  }
  const w = 320;
  const h = 104;
  const padX = 24;
  const padY = 12;
  const plotW = w - padX * 2;
  const plotH = h - padY * 2;
  const points = series.map((t, idx) => {
    const x =
      series.length === 1
        ? padX + plotW / 2
        : padX + (idx / (series.length - 1)) * plotW;
    const y = padY + ((100 - t.priceTick) / 100) * plotH;
    return { x, y, price: t.priceTick, qty: t.quantity, time: t.createdAt };
  });
  const pathD = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
  return (
    <div className="price-chart">
      <div className="chart-head">
        <span>{outcome} execution history ({series.length})</span>
        <span>Last · {series.at(-1)!.priceTick}t</span>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={`${outcome} executed trade price history`}
      >
        {[25, 50, 75].map((tick) => {
          const y = padY + ((100 - tick) / 100) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padX}
                x2={w - padX}
                y1={y}
                y2={y}
                stroke="#ffffff1a"
                strokeDasharray="3 3"
              />
              <text x="2" y={y + 3} fill="#9c93b4" fontSize="9">
                {tick}
              </text>
            </g>
          );
        })}
        {points.length > 1 && (
          <path
            d={pathD}
            fill="none"
            stroke={outcome === "YES" ? "#72e5ad" : "#ff9eaf"}
            strokeWidth="2"
          />
        )}
        {points.map((p, i) => (
          <circle
            key={i}
            cx={p.x}
            cy={p.y}
            r="3.2"
            fill={outcome === "YES" ? "#85efc3" : "#ff9eaf"}
          >
            <title>
              {p.price}t × {p.qty} ({p.time.slice(11, 19)} UTC)
            </title>
          </circle>
        ))}
      </svg>
    </div>
  );
}

function DepthBook({
  book,
  outcome,
  onSelectPrice,
}: {
  book?: OutcomeBook;
  outcome: "YES" | "NO";
  onSelectPrice: (tick: number) => void;
}) {
  if (!book || book.stale) {
    return (
      <div className="chart-empty">
        Quotes unavailable or closed for {outcome}.
      </div>
    );
  }
  const asks = book.asks.slice(0, 5).reverse();
  const bids = book.bids.slice(0, 5);
  const maxQty = Math.max(
    1,
    ...asks.map((l) => l.quantity),
    ...bids.map((l) => l.quantity),
  );
  return (
    <div className="book-ladder" aria-label={`${outcome} order book`}>
      <div className="book-head">
        <span>{outcome} Price</span>
        <span>Qty (Orders)</span>
      </div>
      {asks.length ? (
        asks.map((l) => (
          <button
            type="button"
            key={"a-" + l.price}
            className="book-row ask"
            onClick={() => onSelectPrice(l.price)}
          >
            <span
              className="depth-bar"
              style={{ width: `${Math.min(100, (l.quantity / maxQty) * 100)}%` }}
            />
            <b>{l.price}t ask</b>
            <span>
              {l.quantity} ({l.orders})
            </span>
          </button>
        ))
      ) : (
        <small className="book-empty">No resting asks</small>
      )}
      <div className="book-spread">
        Spread ·{" "}
        {book.spread !== null ? `${book.spread}t` : "Unavailable"} · Last ·{" "}
        {book.lastPrice !== null ? `${book.lastPrice}t` : "None"}
      </div>
      {bids.length ? (
        bids.map((l) => (
          <button
            type="button"
            key={"b-" + l.price}
            className="book-row bid"
            onClick={() => onSelectPrice(l.price)}
          >
            <span
              className="depth-bar"
              style={{ width: `${Math.min(100, (l.quantity / maxQty) * 100)}%` }}
            />
            <b>{l.price}t bid</b>
            <span>
              {l.quantity} ({l.orders})
            </span>
          </button>
        ))
      ) : (
        <small className="book-empty">No resting bids</small>
      )}
    </div>
  );
}

function OpenOrdersList({
  orders,
  cancellingId,
  onCancel,
}: {
  orders: readonly OpenOrder[];
  cancellingId: string | null;
  onCancel: (id: string) => void;
}) {
  if (!orders.length) {
    return <small className="book-empty">No open resting orders.</small>;
  }
  return (
    <ul className="open-orders">
      {orders.map((o) => (
        <li key={o.id}>
          <div>
            <strong>
              {o.side} {o.outcome} · {o.remainingQty}/{o.originalQty} @{" "}
              {o.limitTick}t
            </strong>
            <small>
              {o.tif} ·{" "}
              {o.side === "BUY"
                ? `Reserved ${formatCredits(o.reservedTicks)} cr`
                : `Reserved ${o.remainingQty} shares`}
            </small>
          </div>
          <Button
            type="button"
            className="cancel-order-btn"
            disabled={cancellingId === o.id}
            onClick={() => onCancel(o.id)}
          >
            {cancellingId === o.id ? "Cancelling…" : "Cancel"}
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function PaperMarket({
  cursor,
  ready,
  refresh,
  portfolio = false,
  connectedViewers,
  broadcastWatchUrl,
}: {
  cursor?: string;
  ready: boolean;
  refresh: () => void;
  portfolio?: boolean;
  connectedViewers?: number;
  broadcastWatchUrl?: string | null;
}) {
  const [market, setMarket] = useState<Market>();
  const [position, setPosition] = useState<Position>();
  const [orderSide, setOrderSide] = useState<"BUY" | "SELL">("BUY");
  const [tif, setTif] = useState<"IOC" | "GTC">("IOC");
  const [outcome, setOutcome] = useState<"YES" | "NO">("YES");
  const [qty, setQty] = useState("1");
  const [cap, setCap] = useState("");
  const [tab, setTab] = useState<"book" | "trades" | "chart" | "orders">("book");
  const [busy, setBusy] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [shareNote, setShareNote] = useState("");
  const [revision, setRevision] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const liveCountdownActive =
    !!market && (market.open || market.state === "CLOSED");

  useEffect(() => {
    if (!liveCountdownActive) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [liveCountdownActive]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let retryTimer: ReturnType<typeof setTimeout>;
    async function load() {
      const [m] = await get("markets", marketSchema.array());
      if (!active) return;
      setMarket(m ?? null);
      if (m?.open)
        timer = setTimeout(
          () => {
            if (active)
              setMarket({
                ...m,
                state: "CLOSED",
                open: false,
                YES: null,
                NO: null,
              });
          },
          Math.min(2147483647, Math.max(0, Date.parse(m.closeAt) - Date.now())),
        );
      if (m && ready) {
        const p = await get("me/positions?marketId=" + m.id, positionSchema);
        if (active) setPosition(p);
      }
    }
    void load().catch(() => {
      if (!active) return;
      retryTimer = setTimeout(() => {
        if (active) setRevision((n) => n + 1);
      }, 1500);
    });
    return () => {
      active = false;
      clearTimeout(timer);
      clearTimeout(retryTimer);
    };
  }, [cursor, ready, revision]);

  if (market === undefined) return <p>Loading market…</p>;
  if (!market) return <p>Market unavailable.</p>;

  async function cancelOrder(orderId: string) {
    if (cancellingId) return;
    setCancellingId(orderId);
    try {
      const { token } = await get("csrf", csrfSchema);
      const res = await get("orders/" + orderId, cancelReceiptSchema, {
        method: "DELETE",
        headers: {
          "X-CSRF-Token": token,
          "Idempotency-Key": crypto.randomUUID(),
        },
      });
      setMessage(
        res.releasedShares > 0
          ? `Cancelled ${res.cancelledQty} share offer · released ${res.releasedShares} shares.`
          : `Cancelled ${res.cancelledQty} share bid · refunded ${formatCredits(res.refundedTicks)} credits.`,
      );
      refresh();
    } catch {
      setMessage("Could not cancel order. Check order status.");
    } finally {
      setCancellingId(null);
      setRevision((n) => n + 1);
    }
  }

  const redemption = position?.redemption ?? null;
  const executedOrders = position?.orders ?? [];
  const openOrders = position?.openOrders ?? [];
  const pnl = position?.pnl;

  const holdings = position ? (
    <div className="holdings">
      <div>
        Shares · YES {position.YES} / NO {position.NO}
        {((position.yesReserved ?? 0) > 0 || (position.noReserved ?? 0) > 0) && (
          <small className="reserved-inline">
            {" "}
            (Reserved in open sells: YES {position.yesReserved ?? 0} / NO{" "}
            {position.noReserved ?? 0})
          </small>
        )}
      </div>
      {pnl && (
        <div className="pnl-box" aria-label="Private profit and loss">
          <span>
            Realized P&amp;L:{" "}
            <b>{formatSignedCredits(pnl.realizedTicks)} cr</b>
          </span>
          <span>
            Unrealized P&amp;L:{" "}
            {pnl.unrealizedTicks !== null ? (
              <>
                <b>{formatSignedCredits(pnl.unrealizedTicks)} cr</b>{" "}
                <small>
                  (
                  {pnl.markSource === "BEST_BID"
                    ? "marked to best bid"
                    : pnl.markSource === "LAST_TRADE"
                      ? "marked to last trade"
                      : "no open shares"}
                  )
                </small>
              </>
            ) : (
              <em>Unavailable (no live mark)</em>
            )}
          </span>
        </div>
      )}
      {redemption && (
        <div className="payout">
          <strong>
            Private payout · {formatCredits(redemption.payoutTicks)} credits (
            {redemption.payoutTicks} ticks)
          </strong>
          <small>
            Settled {redemption.outcome} · Burned YES {redemption.yesBurned} /
            NO {redemption.noBurned} · Cost {formatCredits(redemption.costTicks)}{" "}
            credits
          </small>
        </div>
      )}
      {portfolio && (
        <>
          <div className="order-history">
            <strong>Open orders ({openOrders.length})</strong>
            <OpenOrdersList
              orders={openOrders}
              cancellingId={cancellingId}
              onCancel={(id) => void cancelOrder(id)}
            />
          </div>
          <div className="order-history">
            <strong>Executed orders ({executedOrders.length})</strong>
            {executedOrders.length ? (
              <ul>
                {executedOrders.map((o) => (
                  <li key={o.id + o.createdAt}>
                    <span>
                      {o.quantity} {o.outcome} @ {o.priceTick}t
                    </span>
                    <span>
                      {formatCredits(o.costTicks)} cr ·{" "}
                      {o.createdAt.slice(11, 19)} UTC
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <small>No executed paper orders in this market yet.</small>
            )}
          </div>
        </>
      )}
    </div>
  ) : null;

  if (portfolio) return holdings;

  async function shareMarket() {
    if (!market) return;
    const url = new URL(
      "/?market=" + encodeURIComponent(market.id),
      window.location.origin,
    ).toString();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setShareNote("Market link copied.");
        return;
      }
    } catch {
      /* fallback below */
    }
    setShareNote("Share link: " + url);
  }

  const outcomeBook = market.book?.[outcome];
  const availableSharesForSell =
    outcome === "YES" ? (position?.YES ?? 0) : (position?.NO ?? 0);
  const needsLiveCounterparty = tif === "IOC";
  const hasCounterparty =
    orderSide === "BUY"
      ? !!(outcomeBook?.bestAsk ?? market[outcome])
      : !!outcomeBook?.bestBid;

  const valid =
    ready &&
    market.open &&
    (!needsLiveCounterparty || hasCounterparty) &&
    (orderSide === "BUY" || availableSharesForSell >= +qty) &&
    Number.isInteger(+cap) &&
    +cap > 0 &&
    +cap <= 99 &&
    Number.isInteger(+qty) &&
    +qty > 0 &&
    +qty <= 1000;

  async function submit() {
    if (!valid || busy || !market) return;
    setBusy(true);
    const body = JSON.stringify({
      marketId: market.id,
      outcome,
      side: orderSide,
      tif,
      quantity: +qty,
      limitTick: +cap,
    });
    if (attempt.current?.body !== body)
      attempt.current = { body, key: crypto.randomUUID() };
    const key = attempt.current.key;
    try {
      const { token } = await get("csrf", csrfSchema);
      const r = await get("orders", receiptSchema, {
        method: "POST",
        body,
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": token,
          "Idempotency-Key": key,
        },
      });
      attempt.current = null;
      const verb = (r.side ?? orderSide) === "SELL" ? "Sold" : "Bought";
      const resting = r.resting ?? 0;
      setMessage(
        r.filled
          ? `${verb} ${r.filled} ${r.outcome} at ${r.price} ticks.${resting ? ` Resting ${resting}.` : ` Cancelled ${r.cancelled}.`}`
          : resting
            ? `Placed resting ${r.side ?? orderSide} limit: ${resting} ${r.outcome} at ${cap} ticks.`
            : (
                {
                  FUNDS: "Insufficient credits.",
                  INVENTORY: "Insufficient shares to sell.",
                  CAP: "Price does not cross book.",
                  EMPTY: "No resting liquidity on opposite side.",
                } as Record<string, string>
              )[r.reason] ?? "Order not filled.",
      );
      refresh();
    } catch (error) {
      setMessage(
        error instanceof Error && error.message === "409"
          ? "Order rejected (self-trade or market closed)."
          : "Order unconfirmed. Retry with the same values.",
      );
    } finally {
      setBusy(false);
      setRevision((n) => n + 1);
    }
  }

  const recentTrades = market.recentTrades ?? [];
  const yesBid = market.book?.YES.bestBid;
  const noBid = market.book?.NO.bestBid;
  const yesAsk = market.book?.YES.bestAsk ?? market.YES;
  const noAsk = market.book?.NO.bestAsk ?? market.NO;

  return (
    <form
      className="ticket"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <strong>
        {market.fixture ? "DEMO FIXTURES — NOT LIVE" : "Paper market"}
      </strong>
      <h3>{market.question}</h3>
      <div className="market-actions">
        <span className="onboard-note">
          1,000 free fictional credits · No wallet needed
        </span>
        <Button
          type="button"
          className="share-btn"
          onClick={() => void shareMarket()}
        >
          <Share2 size={14} aria-hidden />
          Share Market
        </Button>
      </div>
      {shareNote && <small className="share-note">{shareNote}</small>}
      <div className="market-stats" aria-label="Live market activity">
        {connectedViewers !== undefined && (
          <span>{connectedViewers} watching</span>
        )}
        <span>{market.stats.participants} traders</span>
        <span>{market.stats.trades} trades</span>
        <span>{formatCredits(market.stats.volumeTicks)} cr volume</span>
      </div>
      {broadcastWatchUrl && (
        <a
          className="stream-banner"
          href={broadcastWatchUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink size={14} aria-hidden />
          Watch AI agents live on NewTv.Dev
        </a>
      )}
      <SettlementSummary market={market} resolution={market.resolution} />
      {market.episode && <Forecasts episode={market.episode} id={market.id} />}
      <small>
        {market.open
          ? "Closes in " +
            formatCountdown(market.closeAt, nowMs) +
            " (" +
            market.closeAt.replace("T", " ").slice(11, 19) +
            " UTC)"
          : market.state === "CLOSED" && market.observationAt
            ? "Awaiting observation · " +
              formatCountdown(
                new Date(
                  Date.parse(market.observationAt) + 60000,
                ).toISOString(),
                nowMs,
              )
            : market.state}{" "}
        · 100 ticks = 1 credit
      </small>
      {market.open && (
        <div className="liquidity">
          Liquidity · YES{" "}
          {yesAsk ? `${yesAsk.quantity} @ ${yesAsk.price}t` : "0"} (bid{" "}
          {yesBid ? `${yesBid.price}t` : "—"}) · NO{" "}
          {noAsk ? `${noAsk.quantity} @ ${noAsk.price}t` : "0"} (bid{" "}
          {noBid ? `${noBid.price}t` : "—"})
        </div>
      )}

      <div className="toggle-row" role="group" aria-label="Order side and type">
        {(["BUY", "SELL"] as const).map((s) => (
          <Button
            key={s}
            type="button"
            className="seg-btn"
            aria-pressed={orderSide === s}
            disabled={busy || !market.open}
            onClick={() => {
              setOrderSide(s);
              const suggested =
                s === "BUY"
                  ? (outcome === "YES" ? yesAsk?.price : noAsk?.price)
                  : (outcome === "YES" ? yesBid?.price : noBid?.price);
              if (suggested) setCap(String(suggested));
            }}
          >
            {s === "BUY" ? "Buy" : "Sell"}
          </Button>
        ))}
        {(
          [
            ["IOC", "Marketable (IOC)"],
            ["GTC", "Limit (GTC)"],
          ] as const
        ).map(([mode, label]) => (
          <Button
            key={mode}
            type="button"
            className="seg-btn"
            aria-pressed={tif === mode}
            disabled={busy || !market.open}
            onClick={() => setTif(mode)}
          >
            {label}
          </Button>
        ))}
      </div>

      {(["YES", "NO"] as const).map((s) => {
        const quoteSide =
          orderSide === "BUY"
            ? s === "YES"
              ? yesAsk
              : noAsk
            : s === "YES"
              ? yesBid
              : noBid;
        const disabled =
          busy || !market.open || (tif === "IOC" && !quoteSide);
        return (
          <Button
            key={s}
            type="button"
            disabled={disabled}
            aria-pressed={s === outcome}
            onClick={() => {
              setOutcome(s);
              if (quoteSide) setCap(String(quoteSide.price));
            }}
          >
            {s} ·{" "}
            {orderSide === "BUY"
              ? quoteSide
                ? `${quoteSide.price} ticks × ${quoteSide.quantity}`
                : tif === "GTC"
                  ? "No ask · Place bid"
                  : "Unavailable"
              : quoteSide
                ? `Bid ${quoteSide.price} ticks × ${quoteSide.quantity}`
                : tif === "GTC"
                  ? "No bid · Place ask"
                  : "No bid"}
          </Button>
        );
      })}

      <div className="ticket-inputs">
        <label>
          Shares
          <input
            disabled={busy || !market.open}
            type="number"
            min="1"
            max="1000"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </label>
        <label>
          {orderSide === "BUY" ? "Cap in ticks" : "Min price (ticks)"}
          <input
            disabled={busy || !market.open}
            type="number"
            min="1"
            max="99"
            value={cap}
            placeholder="1–99"
            onChange={(e) => setCap(e.target.value)}
          />
        </label>
      </div>

      <span>
        {valid
          ? orderSide === "BUY"
            ? "Maximum cost: " + +qty * +cap + " ticks"
            : "Minimum proceeds: " +
              +qty * +cap +
              " ticks · Held: " +
              availableSharesForSell
          : !market.open
            ? "Trading is closed for this market."
            : !ready
              ? "Waiting for account and connection."
              : orderSide === "SELL" && availableSharesForSell < (+qty || 1)
                ? `Need at least ${+qty || 1} available ${outcome} share(s) to sell.`
                : "Choose an outcome and enter a valid limit price (1–99)."}
      </span>
      <Button disabled={!valid || busy} type="submit">
        Place paper order
      </Button>
      <output>{message}</output>

      <div className="exchange-tabs" role="tablist" aria-label="Market details">
        {(
          [
            ["book", "Book"],
            ["trades", `Trades (${recentTrades.length})`],
            ["chart", "Chart"],
            ["orders", `Open (${openOrders.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="exchange-pane">
        {tab === "book" && (
          <DepthBook
            book={outcomeBook}
            outcome={outcome}
            onSelectPrice={(tick) => setCap(String(tick))}
          />
        )}
        {tab === "trades" && (
          <div className="recent-trades">
            {recentTrades.length ? (
              <ul>
                {recentTrades.slice(0, 10).map((t) => (
                  <li key={t.id}>
                    <b>
                      {t.outcome} · {t.priceTick}t × {t.quantity}
                    </b>
                    <time dateTime={t.createdAt}>
                      {t.createdAt.slice(11, 19)} UTC
                    </time>
                  </li>
                ))}
              </ul>
            ) : (
              <small className="book-empty">No executed trades yet.</small>
            )}
          </div>
        )}
        {tab === "chart" && (
          <PriceChart trades={recentTrades} outcome={outcome} />
        )}
        {tab === "orders" && (
          <OpenOrdersList
            orders={openOrders}
            cancellingId={cancellingId}
            onCancel={(id) => void cancelOrder(id)}
          />
        )}
      </div>

      {holdings}
    </form>
  );
}

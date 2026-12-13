"use client";
import { useEffect, useState, useRef } from "react";
import { ExternalLink, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { get } from "@/lib/village";
import { csrfSchema } from "@/shared/contracts";
import type { Episode } from "@/shared/episode";
import {
  marketSchema,
  positionSchema,
  receiptSchema,
  type EvidenceReason,
  type Market,
  type Position,
  type Resolution,
} from "@/shared/market";

function formatCredits(ticksValue: string) {
  const n = BigInt(ticksValue);
  const whole = n / BigInt(100);
  const frac = String(n % BigInt(100)).padStart(2, "0");
  return whole.toLocaleString("en-US") + "." + frac;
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
  AUTHORIZED_CANCELLATION: "Authorized operator cancellation under published policy.",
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
      <div>Verified · {resolution.verifiedAt} · Rule {resolution.ruleHash.slice(0, 12)}</div>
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
  const [side, setSide] = useState<"YES" | "NO">("YES");
  const [qty, setQty] = useState("1"),
    [cap, setCap] = useState("");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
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
      if (active) setMarket(null);
    });
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [cursor, ready, revision]);
  if (market === undefined) return <p>Loading market…</p>;
  if (!market) return <p>Market unavailable.</p>;
  const redemption = position?.redemption ?? null;
  const executedOrders = position?.orders ?? [];
  const holdings = position ? (
    <div className="holdings">
      <div>
        Shares · YES {position.YES} / NO {position.NO}
      </div>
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
        <div className="order-history">
          <strong>Executed orders ({executedOrders.length})</strong>
          {executedOrders.length ? (
            <ul>
              {executedOrders.map((o) => (
                <li key={o.id}>
                  <span>
                    BUY {o.quantity} {o.outcome} @ {o.priceTick}t
                  </span>
                  <span>
                    {formatCredits(o.costTicks)} cr · {o.createdAt.slice(11, 19)}{" "}
                    UTC
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <small>No executed paper orders in this market yet.</small>
          )}
        </div>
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
  const valid =
    ready &&
    market.open &&
    !!market[side] &&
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
      outcome: side,
      side: "BUY",
      tif: "IOC",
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
      setMessage(
        r.filled
          ? "Bought " +
              r.filled +
              " " +
              r.outcome +
              " at " +
              r.price +
              " ticks. Cancelled " +
              r.cancelled +
              "."
          : (
              {
                FUNDS: "Insufficient credits.",
                CAP: "Price exceeds cap.",
                EMPTY: "Inventory exhausted.",
              } as Record<string, string>
            )[r.reason],
      );
      refresh();
    } catch (error) {
      setMessage(
        error instanceof Error && error.message === "409"
          ? "Order rejected. Check market status."
          : "Order unconfirmed. Retry with the same values.",
      );
    } finally {
      setBusy(false);
      setRevision((n) => n + 1);
    }
  }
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
                new Date(Date.parse(market.observationAt) + 60000).toISOString(),
                nowMs,
              )
            : market.state}{" "}
        · 100 ticks = 1 credit
      </small>
      {market.open && (
        <div className="liquidity">
          Liquidity · YES {market.YES ? `${market.YES.quantity} @ ${market.YES.price}t` : "0"} ·
          NO {market.NO ? `${market.NO.quantity} @ ${market.NO.price}t` : "0"}
        </div>
      )}
      {(["YES", "NO"] as const).map((s) => (
        <Button
          key={s}
          type="button"
          disabled={busy || !market[s]}
          aria-pressed={s === side}
          onClick={() => {
            setSide(s);
            setCap(String(market[s]?.price));
          }}
        >
          {s} ·{" "}
          {market[s]
            ? market[s].price + " ticks × " + market[s].quantity
            : "Unavailable"}
        </Button>
      ))}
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
        Cap in ticks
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
      <span>
        {valid
          ? "Maximum cost: " + +qty * +cap + " ticks"
          : !market.open
            ? "Trading is closed for this market."
            : !ready
              ? "Waiting for account and connection."
              : "Choose an available ask and enter a cap."}
      </span>
      <Button disabled={!valid || busy} type="submit">
        Place paper order
      </Button>
      <output>{message}</output>
      {holdings}
    </form>
  );
}

"use client";
import { useEffect, useState, useRef } from "react";
import { Button } from "@/components/ui/button";
import { get } from "@/lib/village";
import { csrfSchema } from "@/shared/contracts";
import type { Episode } from "@/shared/episode";
import {
  marketSchema,
  positionSchema,
  receiptSchema,
  type Market,
  type Position,
} from "@/shared/market";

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
        {e.rule.url ? (
          <a href={e.rule.url} target="_blank" rel="noopener noreferrer">
            NOAA observation history ↗
          </a>
        ) : (
          "Simulated only. No live settlement."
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
}: {
  cursor?: string;
  ready: boolean;
  refresh: () => void;
  portfolio?: boolean;
}) {
  const [market, setMarket] = useState<Market>();
  const [position, setPosition] = useState<Position>();
  const [side, setSide] = useState<"YES" | "NO">("YES");
  const [qty, setQty] = useState("1"),
    [cap, setCap] = useState("");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  const attempt = useRef<{ body: string; key: string } | null>(null);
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
            if (active) setMarket({ ...m, open: false, YES: null, NO: null });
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
  const holdings = position ? (
    <div>
      Shares · YES {position.YES} / NO {position.NO}
    </div>
  ) : null;
  if (portfolio) return holdings;
  const valid =
    ready &&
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
      {market.episode && <Forecasts episode={market.episode} id={market.id} />}
      <small>
        {market.open
          ? "Closes " + market.closeAt.replace("T", " ").slice(0, 19) + " UTC"
          : "Closed"}{" "}
        · 100 ticks = 1 credit
      </small>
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
          disabled={busy}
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
          disabled={busy}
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

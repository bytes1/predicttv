"use client";

import { useEffect, useState } from "react";
import { ExternalLink, RefreshCw, Tv } from "lucide-react";
import { Button } from "@/components/ui/button";
import { get } from "@/lib/village";
import {
  streamsResponseSchema,
  streamVerificationSchema,
  type StreamProposal,
  type StreamRule,
  type StreamsResponse,
  type StreamVerification,
} from "@/shared/streams";

interface StoredPick {
  proposalId: string;
  choice: "YES" | "NO";
  rule: StreamRule;
  pickedAt: string;
}

const STORAGE_KEY = "predicttv:stream-picks:v1";

function loadPicks(): Record<string, StoredPick> {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, StoredPick>) : {};
  } catch {
    return {};
  }
}

export function StreamArena() {
  const [data, setData] = useState<StreamsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [picks, setPicks] = useState<Record<string, StoredPick>>(() =>
    typeof window === "undefined" ? {} : loadPicks(),
  );
  const [verifications, setVerifications] = useState<
    Record<string, StreamVerification>
  >({});
  const [checkingId, setCheckingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void get("streams", streamsResponseSchema)
      .then((next) => {
        if (!active) return;
        setData(next);
        setError(false);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError(true);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadTick]);

  function refresh() {
    setLoading(true);
    setError(false);
    setReloadTick((n) => n + 1);
  }

  function choose(proposal: StreamProposal, choice: "YES" | "NO") {
    const entry: StoredPick = {
      proposalId: proposal.id,
      choice,
      rule: proposal.rule,
      pickedAt: new Date().toISOString(),
    };
    setPicks((prev) => {
      const next = { ...prev, [proposal.id]: entry };
      try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* ignore storage quota */
      }
      return next;
    });
  }

  async function verify(proposal: StreamProposal) {
    const rule = picks[proposal.id]?.rule ?? proposal.rule;
    setCheckingId(proposal.id);
    try {
      const res = await get(
        `streams/${encodeURIComponent(rule.streamId)}/check`,
        streamVerificationSchema,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(rule),
        },
      );
      setVerifications((prev) => ({ ...prev, [proposal.id]: res }));
    } catch {
      /* keep prior state on transient error */
    } finally {
      setCheckingId(null);
    }
  }

  return (
    <section className="stream-arena" aria-label="NewTv.Dev live stream predictions">
      <div className="arena-head">
        <div>
          <strong className="arena-badge" data-live={String(data?.mode === "live")}>
            <Tv size={13} aria-hidden />
            {data?.mode === "live"
              ? "LIVE NEWTV.DEV STREAMS"
              : "DEMO STREAM SNAPSHOTS — NOT LIVE"}
          </strong>
          <small>
            NewTv.Dev makes agents watchable. PredictTV makes them playable.
          </small>
        </div>
        <Button
          type="button"
          className="share-btn"
          disabled={loading}
          onClick={() => void refresh()}
        >
          <RefreshCw size={13} aria-hidden />
          {loading ? "Loading…" : "Refresh"}
        </Button>
      </div>

      {error && (
        <p className="chart-empty">
          Could not reach NewTv.Dev live streams right now. Try Refresh.
        </p>
      )}

      {!error && data && !data.streams.length && (
        <p className="chart-empty">
          No active public coding streams on NewTv.Dev right now.
        </p>
      )}

      {data?.streams.map((stream) => (
        <article key={stream.id} className="stream-card">
          <div className="stream-card-head">
            <div>
              <h4>{stream.project}</h4>
              <small>
                {stream.agentName}
                {stream.agentFamily ? ` · ${stream.agentFamily}` : ""} ·{" "}
                {stream.watching} watching
              </small>
            </div>
            <a
              className="watch-mini"
              href={stream.watchUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Watch <ExternalLink size={12} aria-hidden />
            </a>
          </div>
          <div className="stream-telemetry">
            <span className="ok-pill">✓ {stream.checksPassed} passed</span>
            <span className="fail-pill">✕ {stream.checksFailed} failed</span>
            <span>{stream.stepCount} steps</span>
          </div>
          <p className="stream-last">{stream.lastStep}</p>

          <div className="stream-questions">
            {stream.proposals.slice(0, 2).map((p) => {
              const pick = picks[p.id];
              const verdict = verifications[p.id];
              const settledMatch =
                verdict &&
                pick &&
                (verdict.status === "YES" || verdict.status === "NO")
                  ? verdict.status === pick.choice
                    ? "WON"
                    : "MISSED"
                  : null;
              return (
                <div key={p.id} className="stream-q">
                  <strong>{p.question}</strong>
                  <small>
                    {p.resolutionCopy}
                    {p.historicalYesPct !== null
                      ? ` · Historical pass rate: ${p.historicalYesPct}%`
                      : ""}
                  </small>
                  <div className="stream-q-actions">
                    {(["YES", "NO"] as const).map((side) => (
                      <Button
                        key={side}
                        type="button"
                        className="seg-btn"
                        aria-pressed={pick?.choice === side}
                        onClick={() => choose(p, side)}
                      >
                        Predict {side}
                      </Button>
                    ))}
                    <Button
                      type="button"
                      className="share-btn"
                      disabled={checkingId === p.id}
                      onClick={() => void verify(p)}
                    >
                      {checkingId === p.id ? "Checking…" : "Verify outcome"}
                    </Button>
                  </div>
                  {pick && (
                    <small className="pick-note">
                      Your forecast: <b>{pick.choice}</b> (locked at{" "}
                      {pick.rule.baselinePassed}✓ / {pick.rule.baselineFailed}✕)
                    </small>
                  )}
                  {verdict && (
                    <div
                      className="verdict-box"
                      data-status={verdict.status.toLowerCase()}
                    >
                      <b>
                        Oracle · {verdict.status}
                        {settledMatch ? ` (${settledMatch})` : ""}
                      </b>
                      <span>{verdict.reason}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </article>
      ))}
    </section>
  );
}

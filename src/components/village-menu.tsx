"use client";

import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import "./world/world.css";
const Village=dynamic(()=>import("./world/village"),{ssr:false});
class CanvasBoundary extends Component<{children:ReactNode; fallback:()=>void}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  componentDidCatch(){this.props.fallback();}
  render(){return this.state.failed?null:this.props.children;}
}
import { PaperMarket } from "./paper-market";
import { StreamArena } from "./stream-arena";
import { useVillage } from "@/lib/village";
import { ActivityFeed } from "./activity";
import {
  Activity,
  ChartCandlestick,
  ChevronRight,
  ExternalLink,
  ImageIcon,
  Settings,
  Sparkles,
  Type,
  Trophy,
  Users,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

const sections = [
  [
    "Markets",
    ChartCandlestick,
    "Buy at the posted price or better. Unfilled shares cancel immediately.",
  ],
  ["Citizens", Users, "Village residents · Sentinel is inactive"],
  ["Activity", Activity, "Recent public events in the village"],
  ["Portfolio", Wallet, "Your private paper account"],
  ["Leaderboard", Trophy, "Rankings will appear after forecasts settle."],
] as const;

export default function VillageMenu() {
  const [plain, setPlain] = useState(false);
  const [marketsOpen, setMarketsOpen] = useState(false);
  const [marketsView, setMarketsView] = useState<"exchange" | "streams">(
    "exchange",
  );
  const nav = useRef<HTMLElement>(null);
  const [site, setSite] = useState<number>();
  const fallback = () => setPlain(true);
  const { world, account, status, failed, retry } = useVillage();
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.get("market") && !params.get("streams")) return;
    const id = setTimeout(() => {
      if (params.get("streams")) setMarketsView("streams");
      setMarketsOpen(true);
    }, 0);
    return () => clearTimeout(id);
  }, []);
  const joinMarket = () => {
    if (!account && failed) retry();
    setMarketsOpen(true);
  };
  const runtimeBadge =
    !world || world.runtimeState === "fixture"
      ? "DEMO FIXTURES — NOT LIVE"
      : status !== "Connected"
        ? "LIVE · DISCONNECTED"
        : world.runtimeState === "paused"
          ? "LIVE · PAUSED"
          : world.runtimeState === "live"
            ? "LIVE · AUTONOMOUS"
            : "LIVE · WORKER OFFLINE";
  const badgeTone =
    !world || world.runtimeState === "fixture"
      ? "fixture"
      : status !== "Connected"
        ? "disconnected"
        : world.runtimeState;
  return (
    <main className={plain ? "stage plain" : "stage village"}>
      {!plain&&<CanvasBoundary fallback={fallback}><Village events={world?.events} event={world?.events.at(-1)} fallback={fallback}
        open={i=>{
          setSite(i);
          nav.current?.querySelectorAll("button")[[2,0,1,0,2][i]]?.click();
        }}/></CanvasBoundary>}
      <header className="bar">
        <Badge className="badge" data-state={badgeTone}>
          <i aria-hidden />
          {runtimeBadge}
        </Badge>
        {world?.broadcastWatchUrl && (
          <a
            className="watch-link"
            href={world.broadcastWatchUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLink size={14} aria-hidden />
            NewTv.Dev Live
          </a>
        )}
        <Button className="cta-join" type="button" onClick={joinMarket}>
          <Sparkles size={15} aria-hidden />
          Join the Market
        </Button>
        <Sheet>
          <SheetTrigger
            render={<Button className="gear" aria-label="Settings" />}
          >
            <Settings aria-hidden />
          </SheetTrigger>
          <SheetContent className="panel">
            <SheetTitle>Settings</SheetTitle>
            <SheetDescription>Choose how to view the village.</SheetDescription>
            <label>
              <input
                type="checkbox"
                checked={plain}
                onChange={(e) => setPlain(e.target.checked)}
              />
              Text view
            </label>
          </SheetContent>
        </Sheet>
      </header>
      <section className="welcome" aria-labelledby="title">
        <h1 className="logo" id="title">
          <svg
            aria-hidden="true"
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 28 26"
            shapeRendering="crispEdges"
          >
            <path
              fill="#ffbf55"
              d="M6 0h2v2H6zm2 2h2v2H8zm2 2h2v2h-2zm10-4h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zM2 6h24v2h2v14h-2v2h-2v2h-4v-2H8v2H4v-2H2v-2H0V8h2z"
            />
            <path fill="#fff4ce" d="M2 6h24v2H2zM0 8h2v12H0z" />
            <path fill="#bd603a" d="M2 22h24v2H2zm24-14h2v14h-2z" />
            <path
              fill="#211932"
              d="M4 10h15v1h1v9h-1v1H4v-1H3v-9h1zm18 1h3v3h-3zm0 5h3v2h-3z"
            />
            <path fill="#fff4ce" d="M7 13h2v3H7zm7 0h2v3h-2zm-5 4h5v1H9z" />
          </svg>
          <span style={{ color: "inherit" }}>
            Predict<span>TV</span>
          </span>
        </h1>
        <p className="tagline">Watch the future unfold.</p>
        <nav ref={nav} className="menu" aria-label="Village">
          {sections.map(([name, Icon, description]) => (
            <Sheet
              key={name}
              open={name === "Markets" ? marketsOpen : undefined}
              onOpenChange={(open) => {
                if (name === "Markets") setMarketsOpen(open);
                if (!open) setSite(undefined);
              }}
            >
              <SheetTrigger
                render={
                  <Button className={name === "Markets" ? "primary" : ""} />
                }
              >
                <Icon aria-hidden />
                {name}
                <ChevronRight aria-hidden />
              </SheetTrigger>
              <SheetContent className="panel">
                <SheetTitle>{name}</SheetTitle>
                <SheetDescription>{description}</SheetDescription>
                {site!==undefined&&<div className="story">{[
                  "Newsroom · Scout checks incoming solar observations.",
                  "Observatory · Athena checks the evidence and reviews the rule.",
                  "Council · Forge proposes the question for review.",
                  "Exchange · Bull and Bear forecast independently.",
                  "Studio · Echo summarizes public events."
                ][site]}</div>}
                {name === "Activity" && (
                  <ActivityFeed world={world} status={status} />
                )}
                {name === "Citizens" && (
                  <ul className="residents">
                    {(
                      world?.agentStatuses ??
                      world?.citizens.map((c) => ({
                        name: c,
                        enabled: c !== "Sentinel",
                        status: c === "Sentinel" ? "inactive" : "idle",
                        lastActionAt: null,
                      }))
                    )?.map((a) => (
                      <li key={a.name}>
                        <span>{a.name}</span>
                        <span className="agent-meta">
                          <em data-status={a.status}>{a.status}</em>
                          {a.lastActionAt && (
                            <time dateTime={a.lastActionAt}>
                              {a.lastActionAt.slice(11, 19)} UTC
                            </time>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {name === "Portfolio" &&
                  (account ? (
                    <div>
                      <strong className="balance">
                        {(
                          BigInt(account.availableTicks) / BigInt(100)
                        ).toLocaleString("en-US")}.
                        {account.availableTicks.slice(-2).padStart(2, "0")}{" "}
                        paper credits
                      </strong>
                      {BigInt(account.reservedTicks) > BigInt(0) && (
                        <small className="reserved-credits">
                          Reserved in open bids:{" "}
                          {(
                            BigInt(account.reservedTicks) / BigInt(100)
                          ).toLocaleString("en-US")}
                          .{account.reservedTicks.slice(-2).padStart(2, "0")}{" "}
                          credits
                        </small>
                      )}
                      <PaperMarket portfolio ready cursor={world?.cursor} refresh={retry} />
                    </div>
                  ) : failed ? (
                    <Button onClick={retry}>Retry connection</Button>
                  ) : (
                    <p>Opening account…</p>
                  ))}
                {name === "Markets" && (
                  <>
                    <div
                      className="markets-mode-switch"
                      role="tablist"
                      aria-label="Market arena"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={marketsView === "exchange"}
                        onClick={() => setMarketsView("exchange")}
                      >
                        Exchange Market
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={marketsView === "streams"}
                        onClick={() => setMarketsView("streams")}
                      >
                        NewTv.Dev Streams
                      </button>
                    </div>
                    {marketsView === "exchange" ? (
                      <PaperMarket
                        ready={!!account && status === "Connected"}
                        cursor={world?.cursor}
                        connectedViewers={world?.connectedViewers}
                        broadcastWatchUrl={world?.broadcastWatchUrl}
                        refresh={retry}
                      />
                    ) : (
                      <StreamArena />
                    )}
                  </>
                )}
              </SheetContent>
            </Sheet>
          ))}
        </nav>
      </section>
      <footer className="foot">
        <span>
          {plain ? "Village illustration hidden." : "Paper credits only"}
        </span>
        <span className="sync" data-ok={status === "Connected"} role="status">
          {status}
          {world && status === "Connected"
            ? ` · ${world.connectedViewers} watching`
            : ""}
        </span>
        <button onClick={() => setPlain(!plain)}>
          {plain ? <ImageIcon size={17} /> : <Type size={17} />}
          {plain ? "Village view" : "Text view"}
        </button>
      </footer>
    </main>
  );
}

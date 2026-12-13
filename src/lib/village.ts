"use client";

import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import {
  accountSchema,
  csrfSchema,
  eventSchema,
  worldSchema,
  type Account,
  type World,
} from "@/shared/contracts";

export async function get<T>(path: string, schema: z.ZodType<T>, init?: RequestInit) {
  const response = await fetch("/api/" + path, {
    ...init,
    mode: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(String(response.status));
  return schema.parse(await response.json());
}

let pending: Promise<Account> | undefined;
async function enter() {
  try {
    const account = await get("me", accountSchema);
    sessionStorage.removeItem("pending-signup");
    return account;
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "401") throw error;
  }
  const key = sessionStorage.getItem("pending-signup") ?? crypto.randomUUID();
  sessionStorage.setItem("pending-signup", key);
  const { token } = await get("csrf", csrfSchema);
  for (let attempt = 0; ; attempt++) {
    try {
      await get("session", accountSchema, {
        method: "POST",
        headers: { "X-CSRF-Token": token, "Idempotency-Key": key },
      });
      const account = await get("me", accountSchema);
      sessionStorage.removeItem("pending-signup");
      return account;
    } catch (error) {
      if (error instanceof Error && error.message === "409") {
        sessionStorage.removeItem("pending-signup");
        throw error;
      }
      if (attempt >= 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }
}

export function useVillage() {
  const [world, setWorld] = useState<World>();
  const [account, setAccount] = useState<Account>();
  const [status, setStatus] = useState("Connecting");
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const lastResolved = useRef<string | undefined>(undefined);
  const resolvedId = world?.events
    .filter((e) => e.type === "MARKET_RESOLVED")
    .at(-1)?.id;
  useEffect(() => {
    let closed = false;
    const request = (pending ??= enter().finally(() => {
      pending = undefined;
    }));
    request.then(
      (value) => {
        if (!closed) setAccount(value);
      },
      () => {
        if (!closed) setFailed(true);
      },
    );
    return () => {
      closed = true;
    };
  }, [retry]);
  useEffect(() => {
    if (!resolvedId || resolvedId === lastResolved.current) return;
    lastResolved.current = resolvedId;
    let closed = false;
    void get("me", accountSchema)
      .then((value) => {
        if (!closed) setAccount(value);
      })
      .catch(() => {});
    return () => {
      closed = true;
    };
  }, [resolvedId]);

  useEffect(() => {
    if (!world || status !== "Connected") return;
    let closed = false;
    const syncTelemetry = () => {
      void get("world", worldSchema)
        .then((next) => {
          if (closed) return;
          setWorld((prev) =>
            prev
              ? {
                  ...prev,
                  runtimeState: next.runtimeState,
                  connectedViewers: next.connectedViewers,
                  broadcastWatchUrl: next.broadcastWatchUrl,
                  agentStatuses: next.agentStatuses,
                }
              : next,
          );
        })
        .catch(() => {});
    };
    const initial = setTimeout(syncTelemetry, 600);
    const periodic = setInterval(syncTelemetry, 15000);
    return () => {
      closed = true;
      clearTimeout(initial);
      clearInterval(periodic);
    };
    // Refresh live viewer count, watch URL, and agent statuses whenever SSE connects or advances.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world?.cursor, status]);

  useEffect(() => {
    let closed = false,
      delay = 1000;
    let current: World | undefined;
    let stream: EventSource | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let watchdog: ReturnType<typeof setTimeout>;
    let polling: ReturnType<typeof setInterval> | undefined;
    let refreshing = false;
    let generation = 0;
    const refresh = async () => {
      const version = generation;
      const next = await get("world", worldSchema);
      if (closed || generation !== version) return;
      current = next;
      setWorld(next);
    };
    function reconnect(reset = false) {
      if (closed) return;
      generation++;
      stream?.close();
      clearTimeout(watchdog);
      clearTimeout(timer);
      if (reset) current = undefined;
      setStatus("Stale · reconnecting");
      polling ??= setInterval(async () => {
        if (refreshing) return;
        refreshing = true;
        try {
          await refresh();
        } catch {
          /* keep the last snapshot while offline */
        } finally {
          refreshing = false;
        }
      }, 5000);
      timer = setTimeout(connect, delay);
      delay = Math.min(30000, delay * 2);
    }
    function alive() {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => reconnect(), 35000);
    }
    async function connect() {
      try {
        if (!current) await refresh();
        if (closed || !current) return;
        generation++;
        const source = (stream = new EventSource(
          "/api/events?after=" + current.cursor,
        ));
        alive();
        source.onopen = () => {
          generation++;
          clearInterval(polling);
          polling = undefined;
          setStatus("Connected");
          alive();
        };
        source.addEventListener("heartbeat", () => {
          delay = 1000;
          alive();
        });
        source.addEventListener("reset", () => reconnect(true));
        source.onerror = () => reconnect();
        source.onmessage = (message) => {
          if (!current || closed || stream !== source) return;
          try {
            const event = eventSchema.parse(JSON.parse(message.data));
            alive();
            if (BigInt(event.id) <= BigInt(current.cursor)) return;
            if (BigInt(event.id) !== BigInt(current.cursor) + BigInt(1))
              return reconnect(true);
            current = {
              ...current,
              cursor: event.id,
              events: [...current.events, event].slice(-20),
            };
            const committed = current;
            setWorld((prev) =>
              prev
                ? {
                    ...prev,
                    cursor: committed.cursor,
                    events: committed.events,
                  }
                : committed,
            );
            delay = 1000;
          } catch {
            reconnect(true);
          }
        };
      } catch {
        reconnect();
      }
    }
    const offline = () => reconnect();
    window.addEventListener("offline", offline);
    void connect();
    return () => {
      closed = true;
      window.removeEventListener("offline", offline);
      stream?.close();
      clearTimeout(timer);
      clearTimeout(watchdog);
      clearInterval(polling);
    };
  }, []);
  return {
    world,
    account,
    status,
    failed,
    retry: () => {
      setFailed(false);
      setRetry((n) => n + 1);
    },
  };
}

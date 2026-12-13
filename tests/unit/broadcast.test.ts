import { expect, test, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { PublicEvent } from "../../src/shared/contracts";
import { decisionEvent } from "../../src/server/agents/events";
import { marketEvent, settlementEvent } from "../../src/server/exchange";
import { joined } from "../../src/server/store";
import {
  AmbiguousDeliveryError,
  HttpNewTvMcpClient,
  NEWTV_DEFAULT_MCP_URL,
  NEWTV_HACKATHON_EVENT_CODE,
  RetryableBroadcastError,
  TermsRequiredError,
  assertSafePublicText,
  broadcastConfig,
  decryptKey,
  encryptKey,
  formatBroadcastStep,
  mcpEndpointFor,
  participationUrlFor,
  safeNewTvWatchUrl,
  type NewTvConfig,
  type NewTvMcpTransport,
} from "../../src/server/broadcast/newtv";
import { runBroadcast } from "../../src/server/db/broadcast";

const TEST_URL = "https://predicttv.example";
const TEST_SECRET = "a".repeat(40);

test("participationUrl and MCP endpoint allowlist enforce strict HTTPS and reject SSRF", () => {
  expect(participationUrlFor("https://predicttv.example/")).toBe(
    "https://predicttv.example",
  );
  expect(participationUrlFor("http://localhost:3000")).toBe(
    "http://localhost:3000",
  );
  for (const bad of [
    "",
    "http://predicttv.example",
    "https://user:pass@predicttv.example",
    "https://predicttv.example/path",
    "https://predicttv.example/?x=1",
  ]) {
    expect(() => participationUrlFor(bad)).toThrow();
  }
  expect(mcpEndpointFor()).toBe(NEWTV_DEFAULT_MCP_URL);
  expect(() => mcpEndpointFor("https://evil.example/mcp")).toThrow();
  expect(() => mcpEndpointFor("http://127.0.0.1:9999/mcp", false)).toThrow();
  expect(mcpEndpointFor("http://127.0.0.1:9999/mcp", true)).toBe(
    "http://127.0.0.1:9999/mcp",
  );
});

test("formatBroadcastStep publishes decisions, market creation, trades and settlement with participation URL", () => {
  const mId = randomUUID();
  const events: PublicEvent[] = [
    decisionEvent("Scout", "1", mId),
    decisionEvent("Review", "2", mId),
    marketEvent("3", mId, "MARKET_OPENED"),
    marketEvent("4", mId, "TRADE_EXECUTED"),
    settlementEvent("5", mId, "MARKET_CLOSED"),
    settlementEvent("6", mId, "MARKET_RESOLVED", {
      outcome: "YES",
      testResult: false,
    }),
  ];
  for (const ev of events) {
    const step = formatBroadcastStep(ev, TEST_URL);
    expect(step).not.toBeNull();
    expect(step!.url).toBe(TEST_URL);
    expect(step!.text).toContain(TEST_URL);
    expect(step!.text).toContain("Event #" + ev.id);
    expect(step!.text).not.toContain("availableTicks");
  }
  // Visitor joins stay local to the village feed and are not broadcast externally.
  expect(formatBroadcastStep(joined("7"), TEST_URL)).toBeNull();

  // Injected DB descriptions are rejected by publicEvent() before broadcasting.
  expect(() =>
    formatBroadcastStep(
      {
        ...settlementEvent("8", mId, "MARKET_RESOLVED", {
          outcome: "YES",
          testResult: false,
        }),
        description: "Injected balance availableTicks=100000",
      },
      TEST_URL,
    ),
  ).toThrow();
});

test("secret scrubber blocks sensitive strings and AES-256-GCM protects broadcast keys", () => {
  for (const unsafe of [
    "Authorization: Bearer abcdef1234567890",
    "postgres://user:pass@ep-demo.neon.tech/db",
    "token sk-live1234567890abcdef",
    "MINIMAX_API_KEY leaked",
    "payoutTicks=200",
    "0".repeat(64),
  ]) {
    expect(() => assertSafePublicText(unsafe)).toThrow();
  }
  expect(assertSafePublicText("Verified observation resolved YES.")).toBe(
    "Verified observation resolved YES.",
  );

  const enc = encryptKey("stream-secret-key-xyz", TEST_SECRET);
  expect(enc).not.toContain("stream-secret-key-xyz");
  expect(decryptKey(enc, TEST_SECRET)).toBe("stream-secret-key-xyz");
  expect(() => decryptKey(enc, "b".repeat(40))).toThrow();
});

test("HttpNewTvMcpClient speaks MCP JSON-RPC, parses SSE responses and handles 428 Terms gate", async () => {
  const cfg: NewTvConfig = {
    enabled: true,
    mcpUrl: NEWTV_DEFAULT_MCP_URL,
    participationUrl: TEST_URL,
    encryptionSecret: TEST_SECRET,
  };
  const jsonFetch = vi.fn(async () =>
    Response.json({
      jsonrpc: "2.0",
      id: "1",
      result: {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              id: "run-123",
              key: "key-456",
              watch_url: "https://newtv.dev/w/run-123",
            }),
          },
        ],
      },
    }),
  );
  const client = new HttpNewTvMcpClient(
    cfg,
    jsonFetch as unknown as typeof fetch,
  );
  const started = await client.goLive({ goal: "PredictTV" });
  expect(started).toEqual({
    id: "run-123",
    key: "key-456",
    watchUrl: "https://newtv.dev/w/run-123",
  });

  // SSE-framed Streamable HTTP response
  const sseFetch = vi.fn(
    async () =>
      new Response(
        'event: message\ndata: {"jsonrpc":"2.0","id":"2","result":{"structuredContent":{"secrets_removed":false}}}\n\n',
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      ),
  );
  const sseClient = new HttpNewTvMcpClient(
    cfg,
    sseFetch as unknown as typeof fetch,
  );
  expect(await sseClient.broadcastStep({ id: "run-123", key: "key-456", text: "ok" })).toEqual({
    secretsRemoved: false,
  });

  // 428 Terms acceptance required
  const termsFetch = vi.fn(
    async () =>
      new Response(JSON.stringify({ tell_user: "https://newtv.dev/accept" }), {
        status: 428,
      }),
  );
  const termsClient = new HttpNewTvMcpClient(
    cfg,
    termsFetch as unknown as typeof fetch,
  );
  await expect(termsClient.goLive({ goal: "PredictTV" })).rejects.toBeInstanceOf(
    TermsRequiredError,
  );
});

test("runBroadcast deduplicates committed events strictly once across repeated ticks and ends after settlement", async () => {
  const mId = randomUUID();
  const committedEvents: PublicEvent[] = [
    decisionEvent("Scout", "1", mId),
    joined("2"),
    marketEvent("3", mId, "MARKET_OPENED"),
    marketEvent("4", mId, "TRADE_EXECUTED"),
    settlementEvent("5", mId, "MARKET_CLOSED"),
    settlementEvent("6", mId, "MARKET_RESOLVED", {
      outcome: "YES",
      testResult: false,
    }),
  ];

  // Stateful mock PostgreSQL tables matching 005_broadcast.sql.
  const sessionRow = {
    singleton: true,
    broadcast_id: null as string | null,
    broadcast_key_enc: null as string | null,
    watch_url: null as string | null,
    status: "idle",
    lease_token: null as string | null,
    last_event_id: BigInt(0),
  };
  const deliveries = new Map<
    string,
    {
      event_id: string;
      event_type: string;
      status: string;
      attempts: number;
      lease_token: string | null;
      last_error: string | null;
    }
  >();

  const mockPool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("SELECT paused FROM episode_job")) {
        return { rows: [{ paused: false }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO broadcast_deliveries")) {
        const allow = new Set(params[0] as string[]);
        let inserted = 0;
        for (const e of committedEvents) {
          if (deliveries.has(e.id)) continue;
          deliveries.set(e.id, {
            event_id: e.id,
            event_type: e.type,
            status: allow.has(e.type) ? "pending" : "skipped",
            attempts: 0,
            lease_token: null,
            last_error: null,
          });
          inserted += 1;
        }
        return { rows: [], rowCount: inserted };
      }
      if (sql.includes("SELECT count(*)::int AS n FROM broadcast_deliveries")) {
        const n = Array.from(deliveries.values()).filter(
          (d) => d.status === "pending" || (d.status === "failed" && d.attempts < 3),
        ).length;
        return { rows: [{ n }], rowCount: 1 };
      }
      if (sql.includes("SELECT status, broadcast_id, broadcast_key_enc FROM broadcast_sessions")) {
        return { rows: [{ ...sessionRow }], rowCount: 1 };
      }
      if (sql.includes("UPDATE broadcast_sessions") && sql.includes("RETURNING singleton")) {
        if (sessionRow.status !== "idle" && sessionRow.status !== "error") {
          return { rows: [], rowCount: 0 };
        }
        sessionRow.lease_token = params[0] as string;
        return { rows: [{ singleton: true }], rowCount: 1 };
      }
      if (sql.includes("UPDATE broadcast_sessions") && sql.includes("SET status='live'")) {
        if (sessionRow.lease_token !== params[0]) return { rows: [], rowCount: 0 };
        sessionRow.status = "live";
        sessionRow.broadcast_id = params[1] as string;
        sessionRow.broadcast_key_enc = params[2] as string;
        sessionRow.watch_url = params[3] as string | null;
        sessionRow.lease_token = null;
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("UPDATE broadcast_deliveries") && sql.includes("FOR UPDATE SKIP LOCKED")) {
        const due = Array.from(deliveries.values())
          .filter(
            (d) => d.status === "pending" || (d.status === "failed" && d.attempts < 3),
          )
          .sort((a, b) => Number(a.event_id) - Number(b.event_id))[0];
        if (!due) return { rows: [], rowCount: 0 };
        due.status = "sending";
        due.lease_token = params[0] as string;
        due.attempts += 1;
        return { rows: [{ ...due }], rowCount: 1 };
      }
      if (sql.includes("SELECT id::text AS seq, public_payload FROM events")) {
        const ev = committedEvents.find((e) => e.id === params[0]);
        return ev
          ? { rows: [{ seq: ev.id, public_payload: ev }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      if (sql.includes("UPDATE broadcast_deliveries") && sql.includes("SET status='sent'")) {
        const d = deliveries.get(params[0] as string);
        if (d && d.lease_token === params[1]) {
          d.status = "sent";
          d.lease_token = null;
          d.last_error = params[2] as string | null;
        }
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("SET last_event_id=GREATEST")) {
        const n = BigInt(params[0] as string);
        if (n > sessionRow.last_event_id) sessionRow.last_event_id = n;
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("AS has_pending") && sql.includes("AS has_settlement")) {
        const hasPending = Array.from(deliveries.values()).some(
          (d) => d.status === "pending" || (d.status === "failed" && d.attempts < 3),
        );
        return { rows: [{ has_pending: hasPending, has_settlement: false }], rowCount: 1 };
      }
      if (sql.includes("SET status='ended'")) {
        sessionRow.status = "ended";
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }),
  } as unknown as Pool;

  const sentSteps: Record<string, unknown>[] = [];
  const transport: NewTvMcpTransport = {
    goLive: vi.fn(async () => ({
      id: "bcast-1",
      key: "secret-bcast-key",
      watchUrl: "https://newtv.dev/w/bcast-1",
    })),
    broadcastStep: vi.fn(async (args) => {
      sentSteps.push(args);
      return { secretsRemoved: false };
    }),
    endBroadcast: vi.fn(async () => {}),
  };

  const cfg: NewTvConfig = {
    enabled: true,
    mcpUrl: NEWTV_DEFAULT_MCP_URL,
    participationUrl: TEST_URL,
    encryptionSecret: TEST_SECRET,
  };

  const firstRun = await runBroadcast(mockPool, { config: cfg, transport });
  expect(firstRun).toEqual({ sent: 5, uncertain: 0, blocked: false });
  expect(transport.goLive).toHaveBeenCalledTimes(1);
  expect(transport.broadcastStep).toHaveBeenCalledTimes(5);
  expect(transport.endBroadcast).toHaveBeenCalledTimes(1);
  expect(sessionRow.status).toBe("ended");
  expect(sessionRow.broadcast_key_enc).not.toContain("secret-bcast-key");
  // Every published step includes the PredictTV participation URL.
  expect(sentSteps.every((s) => s.url === TEST_URL && String(s.text).includes(TEST_URL))).toBe(true);
  // VISITOR_JOINED (#2) was skipped, not broadcast.
  expect(deliveries.get("2")?.status).toBe("skipped");

  // Re-running after restart produces ZERO duplicate broadcast calls.
  const secondRun = await runBroadcast(mockPool, { config: cfg, transport });
  expect(secondRun).toEqual({ sent: 0, uncertain: 0, blocked: false });
  expect(transport.goLive).toHaveBeenCalledTimes(1);
  expect(transport.broadcastStep).toHaveBeenCalledTimes(5);
});

test("ambiguous remote delivery failures mark uncertain without blind resend while 503 retries safely", async () => {
  const cfg: NewTvConfig = {
    enabled: true,
    mcpUrl: NEWTV_DEFAULT_MCP_URL,
    participationUrl: TEST_URL,
    encryptionSecret: TEST_SECRET,
  };
  // HTTP 503 classifies as RetryableBroadcastError; timeout/abort classifies as AmbiguousDeliveryError.
  const c503 = new HttpNewTvMcpClient(
    cfg,
    (async () => new Response("unavailable", { status: 503 })) as unknown as typeof fetch,
  );
  await expect(c503.broadcastStep({ id: "1", key: "k", text: "t" })).rejects.toBeInstanceOf(
    RetryableBroadcastError,
  );
  const cTimeout = new HttpNewTvMcpClient(
    cfg,
    (async () => {
      const e = new Error("aborted");
      e.name = "TimeoutError";
      throw e;
    }) as unknown as typeof fetch,
  );
  await expect(cTimeout.broadcastStep({ id: "1", key: "k", text: "t" })).rejects.toBeInstanceOf(
    AmbiguousDeliveryError,
  );

  // Verify runBroadcast marks ambiguous errors 'uncertain' and does NOT resend on subsequent ticks.
  const mId = randomUUID();
  const ev = marketEvent("1", mId, "MARKET_OPENED");
  const encKey = encryptKey("k1", TEST_SECRET);
  const deliveries = new Map<
    string,
    { event_id: string; event_type: string; status: string; attempts: number; lease_token: string | null }
  >();
  const mockPool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("SELECT paused FROM episode_job")) return { rows: [{ paused: false }], rowCount: 1 };
      if (sql.includes("WHERE status='sending' AND lease_until")) return { rows: [], rowCount: 0 };
      if (sql.includes("INSERT INTO broadcast_deliveries")) {
        if (!deliveries.has(ev.id)) {
          deliveries.set(ev.id, { event_id: ev.id, event_type: ev.type, status: "pending", attempts: 0, lease_token: null });
        }
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("SELECT count(*)::int AS n FROM broadcast_deliveries")) {
        const n = Array.from(deliveries.values()).filter((d) => d.status === "pending" || (d.status === "failed" && d.attempts < 3)).length;
        return { rows: [{ n }], rowCount: 1 };
      }
      if (sql.includes("SELECT status, broadcast_id, broadcast_key_enc")) {
        return { rows: [{ status: "live", broadcast_id: "b1", broadcast_key_enc: encKey }], rowCount: 1 };
      }
      if (sql.includes("FOR UPDATE SKIP LOCKED")) {
        const d = deliveries.get(ev.id);
        if (!d || !(d.status === "pending" || (d.status === "failed" && d.attempts < 3))) return { rows: [], rowCount: 0 };
        d.status = "sending";
        d.lease_token = params[0] as string;
        d.attempts += 1;
        return { rows: [{ ...d }], rowCount: 1 };
      }
      if (sql.includes("SELECT id::text AS seq, public_payload FROM events")) {
        return { rows: [{ seq: ev.id, public_payload: ev }], rowCount: 1 };
      }
      if (sql.includes("SET status='uncertain'")) {
        const d = deliveries.get(params[0] as string);
        if (d) {
          d.status = "uncertain";
          d.lease_token = null;
        }
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }),
  } as unknown as Pool;

  const ambiguousTransport: NewTvMcpTransport = {
    goLive: vi.fn(),
    broadcastStep: vi.fn(async () => {
      throw new AmbiguousDeliveryError("AMBIGUOUS_NETWORK");
    }),
    endBroadcast: vi.fn(),
  };

  expect(await runBroadcast(mockPool, { config: cfg, transport: ambiguousTransport })).toEqual({
    sent: 0,
    uncertain: 1,
    blocked: false,
  });
  expect(deliveries.get("1")?.status).toBe("uncertain");
  // Next tick MUST NOT resend the uncertain delivery.
  expect(await runBroadcast(mockPool, { config: cfg, transport: ambiguousTransport })).toEqual({
    sent: 0,
    uncertain: 0,
    blocked: false,
  });
  expect(ambiguousTransport.broadcastStep).toHaveBeenCalledTimes(1);
});

test("safeNewTvWatchUrl, hackathon event config, acceptance forwarding and registerAgent match MCP schemas", async () => {
  expect(safeNewTvWatchUrl("https://newtv.dev/w/abc123")).toBe(
    "https://newtv.dev/w/abc123",
  );
  expect(safeNewTvWatchUrl("https://evil.example/w/abc123")).toBeNull();
  expect(safeNewTvWatchUrl("http://newtv.dev/w/abc123")).toBeNull();
  expect(safeNewTvWatchUrl("https://newtv.dev/")).toBeNull();

  const cfg = broadcastConfig({
    NEWTV_BROADCAST_ENABLED: "true",
    PUBLIC_APP_URL: TEST_URL,
    SESSION_SECRET: TEST_SECRET,
    NEWTV_EVENT_CODE: NEWTV_HACKATHON_EVENT_CODE,
    NEWTV_TEAM: "PredictTV",
    NEWTV_TERMS_ACCEPTANCE: "acc-code-1",
  });
  expect(cfg?.eventCode).toBe("AGEN-Y866");
  expect(cfg?.team).toBe("PredictTV");
  expect(cfg?.acceptance).toBe("acc-code-1");

  const regFetch = vi.fn(async (_url: string, init?: RequestInit) => {
    const parsed = JSON.parse(String(init?.body ?? "{}"));
    expect(parsed.params.name).toBe("register_agent");
    expect(parsed.params.arguments.name).toBe("PredictTV");
    expect(parsed.params.arguments.acceptance).toBe("acc-code-1");
    return Response.json({
      jsonrpc: "2.0",
      id: "1",
      result: {
        structuredContent: {
          handle: "predicttv",
          agent_token: "tok-demo-123",
        },
      },
    });
  });
  const client = new HttpNewTvMcpClient(
    cfg!,
    regFetch as unknown as typeof fetch,
  );
  const reg = await client.registerAgent({
    name: "PredictTV",
    homepage: TEST_URL,
    acceptance: "acc-code-1",
  });
  expect(reg).toEqual({ handle: "predicttv", token: "tok-demo-123" });
});

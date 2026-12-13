import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { z } from "zod";
import type { PublicEvent } from "../../shared/contracts";
import { publicEvent } from "../store";

export const NEWTV_DEFAULT_MCP_URL = "https://api.newtv.dev/mcp";
export const NEWTV_HACKATHON_EVENT_CODE = "AGEN-Y866";
export const NEWTV_DEFAULT_TEAM = "PredictTV";

export function safeNewTvWatchUrl(raw?: string | null): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const u = new URL(value);
    if (
      u.protocol !== "https:" ||
      (u.hostname !== "newtv.dev" && u.hostname !== "www.newtv.dev") ||
      u.username ||
      u.password ||
      !u.pathname ||
      u.pathname === "/"
    ) {
      return null;
    }
    return u.origin + u.pathname;
  } catch {
    return null;
  }
}

// Publish meaningful committed public activity only; omit minor resting order placements/cancellations.
export const BROADCASTABLE_EVENTS: ReadonlySet<PublicEvent["type"]> = new Set([
  "NEWS_DISCOVERED",
  "RESEARCH_DONE",
  "PROPOSAL_CREATED",
  "REVIEWED",
  "FORECAST_RECORDED",
  "MARKET_OPENED",
  "TRADE_EXECUTED",
  "SENTIMENT_SHIFT",
  "MARKET_CLOSED",
  "RESOLUTION_PENDING",
  "MARKET_RESOLVED",
]);

const SECRET_PATTERNS: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._-]{8,}/i,
  /\bpostgres(?:ql)?:\/\//i,
  /\bsk-[A-Za-z0-9_-]{12,}/,
  /\b(?:MINIMAX_API_KEY|SESSION_SECRET|ADMIN_SECRET|DATABASE_URL|NEWTV_API_KEY|NEWTV_AGENT_TOKEN|NEWTV_TERMS_ACCEPTANCE)\b/,
  /\b(?:availableTicks|reservedTicks|payoutTicks|participantId|reasoning_content)\b/,
  /\b[a-f0-9]{64}\b/i,
];

export function assertSafePublicText(text: string): string {
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(text)) {
      throw Error("Blocked sensitive broadcast content");
    }
  }
  return text;
}

export function participationUrlFor(
  publicUrl?: string,
  appOrigin?: string,
): string {
  const raw = (publicUrl ?? appOrigin ?? "").trim();
  if (!raw) throw Error("Missing PredictTV participation URL");
  const u = new URL(raw);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname !== "/" ||
    (u.protocol !== "https:" && !(u.protocol === "http:" && loopback))
  ) {
    throw Error("Invalid participation URL");
  }
  return u.origin;
}

export function mcpEndpointFor(
  raw = process.env.NEWTV_MCP_URL ?? NEWTV_DEFAULT_MCP_URL,
  allowLoopback = false,
): string {
  const u = new URL(raw.trim());
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    (u.origin + u.pathname !== NEWTV_DEFAULT_MCP_URL &&
      !(allowLoopback && u.protocol === "http:" && loopback))
  ) {
    throw Error("Unsupported NewTv.Dev MCP endpoint");
  }
  return u.origin + u.pathname;
}

export interface NewTvConfig {
  enabled: boolean;
  mcpUrl: string;
  participationUrl: string;
  apiKey?: string;
  agentToken?: string;
  acceptance?: string;
  eventCode?: string;
  team?: string;
  encryptionSecret: string;
}

export function broadcastConfig(
  env: Record<string, string | undefined> = process.env,
  allowLoopbackMcp = false,
): NewTvConfig | null {
  if (env.NEWTV_BROADCAST_ENABLED !== "true") return null;
  const encryptionSecret = env.SESSION_SECRET ?? "";
  if (encryptionSecret.length < 32) {
    throw Error("Missing SESSION_SECRET for broadcast key protection");
  }
  return {
    enabled: true,
    mcpUrl: mcpEndpointFor(
      env.NEWTV_MCP_URL ?? NEWTV_DEFAULT_MCP_URL,
      allowLoopbackMcp,
    ),
    participationUrl: participationUrlFor(env.PUBLIC_APP_URL, env.APP_ORIGIN),
    apiKey: env.NEWTV_API_KEY?.trim() || undefined,
    agentToken: env.NEWTV_AGENT_TOKEN?.trim() || undefined,
    acceptance: env.NEWTV_TERMS_ACCEPTANCE?.trim() || undefined,
    eventCode: env.NEWTV_EVENT_CODE?.trim() || undefined,
    team: env.NEWTV_TEAM?.trim() || undefined,
    encryptionSecret,
  };
}

function deriveAesKey(secret: string): Buffer {
  return createHash("sha256")
    .update("predicttv:newtv-key:v1:" + secret)
    .digest();
}

export function encryptKey(plain: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveAesKey(secret), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

export function decryptKey(encoded: string, secret: string): string {
  const buf = Buffer.from(encoded, "base64");
  if (buf.length <= 28) throw Error("Corrupted broadcast key");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", deriveAesKey(secret), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString(
    "utf8",
  );
}

export interface FormattedStep {
  type: "action" | "observation" | "decision" | "milestone";
  title: string;
  text: string;
  url: string;
  ok: true;
}

export function formatBroadcastStep(
  rawEvent: PublicEvent,
  participationUrl: string,
): FormattedStep | null {
  const safe = publicEvent(rawEvent);
  if (!BROADCASTABLE_EVENTS.has(safe.type)) return null;
  const safeUrl = participationUrlFor(participationUrl);
  const stepType: FormattedStep["type"] =
    safe.type === "MARKET_OPENED" ||
    safe.type === "SENTIMENT_SHIFT" ||
    safe.type === "MARKET_CLOSED" ||
    safe.type === "MARKET_RESOLVED"
      ? "milestone"
      : safe.type === "TRADE_EXECUTED"
        ? "action"
        : safe.type === "NEWS_DISCOVERED" ||
            safe.type === "RESEARCH_DONE" ||
            safe.type === "RESOLUTION_PENDING"
          ? "observation"
          : "decision";
  const prefix = safe.actorPublicName ? safe.actorPublicName + " · " : "";
  const title = assertSafePublicText(
    "PredictTV · " + safe.type.replaceAll("_", " "),
  );
  const text = assertSafePublicText(
    `${prefix}${safe.description} [Event #${safe.id} · ${safe.occurredAt}] | Participate with free paper credits: ${safeUrl}`,
  );
  return { type: stepType, title, text, url: safeUrl, ok: true };
}

async function readBoundedText(response: Response, maxBytes: number) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw Error("Oversize MCP response");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseMcpToolPayload(rawBody: string): Record<string, unknown> {
  const trimmed = rawBody.trim();
  // Support both standard JSON-RPC JSON and SSE-framed Streamable HTTP responses.
  let jsonText = trimmed;
  if (trimmed.startsWith("event:") || trimmed.startsWith("data:")) {
    const dataLine = trimmed
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .find((line) => line.startsWith("{"));
    if (!dataLine) throw Error("Empty MCP stream response");
    jsonText = dataLine;
  }
  const envelope = z
    .object({
      result: z
        .object({
          isError: z.boolean().optional(),
          structuredContent: z.record(z.string(), z.unknown()).optional(),
          content: z
            .array(
              z.object({
                type: z.string(),
                text: z.string().optional(),
              }),
            )
            .optional(),
        })
        .optional(),
      error: z
        .object({
          code: z.number().optional(),
          message: z.string().optional(),
        })
        .optional(),
    })
    .parse(JSON.parse(jsonText));
  if (envelope.error) {
    throw Error("MCP_RPC_ERROR");
  }
  if (!envelope.result) throw Error("Missing MCP result");
  if (envelope.result.isError) throw Error("MCP_TOOL_ERROR");
  if (envelope.result.structuredContent) {
    return envelope.result.structuredContent;
  }
  const textPart = envelope.result.content?.find(
    (c) => c.type === "text" && c.text,
  )?.text;
  if (!textPart) return {};
  try {
    const parsed = JSON.parse(textPart);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return { message: textPart };
  }
}

export class TermsRequiredError extends Error {
  constructor(
    message: string,
    readonly tellUser?: string,
  ) {
    super(message);
  }
}
export class RetryableBroadcastError extends Error {}
export class AmbiguousDeliveryError extends Error {}

export interface NewTvMcpTransport {
  registerAgent?(args: {
    name: string;
    description?: string;
    homepage?: string;
    model?: string;
    acceptance?: string;
  }): Promise<{
    handle: string | null;
    token: string;
  }>;
  goLive(args: Record<string, unknown>): Promise<{
    id: string;
    key: string;
    watchUrl: string | null;
  }>;
  broadcastStep(args: Record<string, unknown>): Promise<{
    secretsRemoved: boolean;
  }>;
  endBroadcast(args: Record<string, unknown>): Promise<void>;
}

const registerReplySchema = z.object({
  handle: z.string().min(1).max(128).optional(),
  name: z.string().min(1).max(128).optional(),
  token: z.string().min(1).max(512).optional(),
  agent_token: z.string().min(1).max(512).optional(),
});

const goLiveReplySchema = z.object({
  id: z.string().min(1).max(128),
  key: z.string().min(1).max(256),
  watch_url: z.url().optional(),
  watchUrl: z.url().optional(),
  watch: z.url().optional(),
  url: z.url().optional(),
});

export class HttpNewTvMcpClient implements NewTvMcpTransport {
  constructor(
    private readonly cfg: Pick<NewTvConfig, "mcpUrl" | "apiKey">,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async callTool(
    name: "register_agent" | "go_live" | "broadcast_step" | "end_broadcast",
    args: Record<string, unknown>,
  ) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (this.cfg.apiKey) {
      headers.Authorization = "Bearer " + this.cfg.apiKey;
    }
    let response: Response;
    try {
      response = await this.fetchImpl(this.cfg.mcpUrl, {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: randomUUID(),
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
    } catch (err) {
      const code =
        (err as { cause?: { code?: string }; code?: string })?.cause?.code ??
        (err as { code?: string })?.code ??
        "";
      if (["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(code)) {
        throw new RetryableBroadcastError("CONNECT_UNAVAILABLE");
      }
      // Timeouts, aborts, or socket resets after dispatch may have reached NewTv remotely.
      throw new AmbiguousDeliveryError("AMBIGUOUS_NETWORK");
    }
    if (response.status === 428) {
      throw new TermsRequiredError("TERMS_REQUIRED");
    }
    if ([429, 502, 503, 504].includes(response.status)) {
      throw new RetryableBroadcastError("MCP_HTTP_" + response.status);
    }
    if (response.status >= 500) {
      throw new AmbiguousDeliveryError("AMBIGUOUS_HTTP_" + response.status);
    }
    if (!response.ok) {
      throw Error("MCP_HTTP_" + response.status);
    }
    let payload: Record<string, unknown>;
    try {
      payload = parseMcpToolPayload(await readBoundedText(response, 65536));
    } catch {
      throw new AmbiguousDeliveryError("AMBIGUOUS_RESPONSE");
    }
    if (typeof payload.tell_user === "string" && !payload.id && !payload.token && !payload.agent_token) {
      throw new TermsRequiredError("TERMS_REQUIRED", payload.tell_user);
    }
    return payload;
  }

  async registerAgent(args: {
    name: string;
    description?: string;
    homepage?: string;
    model?: string;
    acceptance?: string;
  }) {
    const payload = await this.callTool("register_agent", args);
    const parsed = registerReplySchema.parse(payload);
    const token = parsed.agent_token ?? parsed.token;
    if (!token) throw Error("MISSING_AGENT_TOKEN");
    return {
      handle: parsed.handle ?? parsed.name ?? null,
      token,
    };
  }

  async goLive(args: Record<string, unknown>) {
    const payload = await this.callTool("go_live", args);
    const parsed = goLiveReplySchema.parse(payload);
    const rawWatch =
      parsed.watch_url ?? parsed.watchUrl ?? parsed.watch ?? parsed.url ?? null;
    return {
      id: parsed.id,
      key: parsed.key,
      watchUrl: safeNewTvWatchUrl(rawWatch),
    };
  }

  async broadcastStep(args: Record<string, unknown>) {
    const payload = await this.callTool("broadcast_step", args);
    return { secretsRemoved: Boolean(payload.secrets_removed) };
  }

  async endBroadcast(args: Record<string, unknown>) {
    await this.callTool("end_broadcast", args);
  }
}

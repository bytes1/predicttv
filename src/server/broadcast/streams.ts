import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  liveStreamSchema,
  streamsResponseSchema,
  streamVerificationSchema,
  type LiveStream,
  type StreamProposal,
  type StreamRule,
  type StreamsResponse,
  type StreamVerification,
} from "../../shared/streams";
import {
  NEWTV_DEFAULT_MCP_URL,
  assertSafePublicText,
  mcpEndpointFor,
  safeNewTvWatchUrl,
} from "./newtv";

const rawStreamSchema = z.object({
  id: z.string().min(1).max(64),
  goal: z.string().optional().nullable(),
  project: z.string().optional().nullable(),
  agent: z
    .object({
      name: z.string().optional().nullable(),
      family: z.string().optional().nullable(),
    })
    .optional()
    .nullable(),
  stepCount: z.number().int().nonnegative().optional(),
  lastStep: z.string().optional().nullable(),
  checks: z
    .object({
      passed: z.number().int().nonnegative().optional(),
      failed: z.number().int().nonnegative().optional(),
    })
    .optional()
    .nullable(),
  quietSeconds: z.number().int().nonnegative().optional(),
  watching: z.number().int().nonnegative().optional(),
});

function safeClip(raw: string | null | undefined, max: number, fallback: string) {
  const clean = (raw ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  const clipped = clean.length > max ? clean.slice(0, max - 1) + "…" : clean;
  if (!clipped) return fallback;
  try {
    return assertSafePublicText(clipped);
  } catch {
    return fallback;
  }
}

export function buildStreamProposals(
  stream: {
    id: string;
    project: string;
    stepCount: number;
    checksPassed: number;
    checksFailed: number;
  },
  nowMs: number,
): StreamProposal[] {
  const totalChecks = stream.checksPassed + stream.checksFailed;
  const passPct =
    totalChecks > 0
      ? Math.min(99, Math.max(1, Math.round((stream.checksPassed / totalChecks) * 100)))
      : null;
  const deadlineAt = new Date(nowMs + 15 * 60000).toISOString();
  const targetSteps = stream.stepCount + 15;

  const proposals: StreamProposal[] = [
    {
      id: `${stream.id}:next-check`,
      kind: "NEXT_CHECK_PASS",
      question: `Will ${stream.project}'s next recorded check pass?`,
      resolutionCopy: `YES if passed checks rise above ${stream.checksPassed} before failures exceed ${stream.checksFailed}; NO if a new failure lands first.`,
      historicalYesPct: passPct,
      rule: {
        kind: "NEXT_CHECK_PASS",
        streamId: stream.id,
        baselinePassed: stream.checksPassed,
        baselineFailed: stream.checksFailed,
        baselineSteps: stream.stepCount,
        targetSteps: null,
        deadlineAt,
      },
    },
    {
      id: `${stream.id}:recovery`,
      kind: "ERROR_RECOVERY",
      question:
        stream.checksFailed > 0
          ? `Will ${stream.project} land 2+ clean passing checks with zero new failures?`
          : `Will ${stream.project} keep a clean streak for 2+ more passing checks?`,
      resolutionCopy: `YES once passed checks reach ${stream.checksPassed + 2} with failures still at ${stream.checksFailed}; NO if any new failure occurs.`,
      historicalYesPct:
        passPct !== null
          ? Math.min(99, Math.max(1, Math.round((passPct / 100) ** 2 * 100)))
          : null,
      rule: {
        kind: "ERROR_RECOVERY",
        streamId: stream.id,
        baselinePassed: stream.checksPassed,
        baselineFailed: stream.checksFailed,
        baselineSteps: stream.stepCount,
        targetSteps: null,
        deadlineAt,
      },
    },
    {
      id: `${stream.id}:steps`,
      kind: "STEP_MILESTONE",
      question: `Will ${stream.project} reach at least ${targetSteps} steps within 15 minutes?`,
      resolutionCopy: `YES once live step count reaches >= ${targetSteps} before ${deadlineAt.slice(11, 16)} UTC; NO after deadline.`,
      historicalYesPct: null,
      rule: {
        kind: "STEP_MILESTONE",
        streamId: stream.id,
        baselinePassed: stream.checksPassed,
        baselineFailed: stream.checksFailed,
        baselineSteps: stream.stepCount,
        targetSteps,
        deadlineAt,
      },
    },
  ];
  return proposals;
}

export function evaluateStreamRule(
  rule: StreamRule,
  current: {
    checksPassed: number;
    checksFailed: number;
    stepCount: number;
  } | null,
  nowMs: number,
): StreamVerification {
  const checkedAt = new Date(nowMs).toISOString();
  const expired = nowMs >= Date.parse(rule.deadlineAt);
  if (!current) {
    return streamVerificationSchema.parse({
      streamId: rule.streamId,
      status: expired ? "DISPUTED" : "PENDING",
      reason: expired
        ? "Stream ended or became unavailable before deterministic verification."
        : "Stream not currently in live feed; awaiting next snapshot.",
      checkedAt,
      currentPassed: null,
      currentFailed: null,
      currentSteps: null,
    });
  }

  const dp = current.checksPassed - rule.baselinePassed;
  const df = current.checksFailed - rule.baselineFailed;

  if (rule.kind === "NEXT_CHECK_PASS") {
    if (df > 0) {
      return streamVerificationSchema.parse({
        streamId: rule.streamId,
        status: "NO",
        reason: `New check failure recorded (${current.checksFailed} vs baseline ${rule.baselineFailed}).`,
        checkedAt,
        currentPassed: current.checksPassed,
        currentFailed: current.checksFailed,
        currentSteps: current.stepCount,
      });
    }
    if (dp > 0) {
      return streamVerificationSchema.parse({
        streamId: rule.streamId,
        status: "YES",
        reason: `Next check passed cleanly (${current.checksPassed} vs baseline ${rule.baselinePassed}, 0 new failures).`,
        checkedAt,
        currentPassed: current.checksPassed,
        currentFailed: current.checksFailed,
        currentSteps: current.stepCount,
      });
    }
    return streamVerificationSchema.parse({
      streamId: rule.streamId,
      status: expired ? "DISPUTED" : "PENDING",
      reason: expired
        ? "Deadline passed with no new check recorded (disputed)."
        : `Awaiting next check (still ${current.checksPassed} passed / ${current.checksFailed} failed).`,
      checkedAt,
      currentPassed: current.checksPassed,
      currentFailed: current.checksFailed,
      currentSteps: current.stepCount,
    });
  }

  if (rule.kind === "ERROR_RECOVERY") {
    if (df > 0) {
      return streamVerificationSchema.parse({
        streamId: rule.streamId,
        status: "NO",
        reason: `Recovery broken by a new failure (${current.checksFailed} total failures).`,
        checkedAt,
        currentPassed: current.checksPassed,
        currentFailed: current.checksFailed,
        currentSteps: current.stepCount,
      });
    }
    if (dp >= 2) {
      return streamVerificationSchema.parse({
        streamId: rule.streamId,
        status: "YES",
        reason: `Clean recovery verified: +${dp} passing checks with 0 new failures.`,
        checkedAt,
        currentPassed: current.checksPassed,
        currentFailed: current.checksFailed,
        currentSteps: current.stepCount,
      });
    }
    return streamVerificationSchema.parse({
      streamId: rule.streamId,
      status: expired ? "NO" : "PENDING",
      reason: expired
        ? `Deadline reached with only +${dp} new passing check(s) (needed +2).`
        : `In progress: +${dp}/2 passing checks with 0 new failures.`,
      checkedAt,
      currentPassed: current.checksPassed,
      currentFailed: current.checksFailed,
      currentSteps: current.stepCount,
    });
  }

  // STEP_MILESTONE
  const target = rule.targetSteps ?? rule.baselineSteps + 15;
  if (current.stepCount >= target) {
    return streamVerificationSchema.parse({
      streamId: rule.streamId,
      status: "YES",
      reason: `Milestone reached: ${current.stepCount} steps >= ${target} target.`,
      checkedAt,
      currentPassed: current.checksPassed,
      currentFailed: current.checksFailed,
      currentSteps: current.stepCount,
    });
  }
  return streamVerificationSchema.parse({
    streamId: rule.streamId,
    status: expired ? "NO" : "PENDING",
    reason: expired
      ? `Deadline reached at ${current.stepCount} steps (below ${target}).`
      : `Progress: ${current.stepCount}/${target} steps recorded.`,
    checkedAt,
    currentPassed: current.checksPassed,
    currentFailed: current.checksFailed,
    currentSteps: current.stepCount,
  });
}

function parseMcpPayload(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  let jsonText = trimmed;
  if (trimmed.startsWith("event:") || trimmed.startsWith("data:")) {
    const line = trimmed
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .find((l) => l.startsWith("{"));
    if (!line) throw Error("Empty MCP stream response");
    jsonText = line;
  }
  const env = z
    .object({
      result: z
        .object({
          isError: z.boolean().optional(),
          structuredContent: z.record(z.string(), z.unknown()).optional(),
          content: z
            .array(z.object({ type: z.string(), text: z.string().optional() }))
            .optional(),
        })
        .optional(),
    })
    .parse(JSON.parse(jsonText));
  if (!env.result || env.result.isError) throw Error("MCP stream call failed");
  if (env.result.structuredContent) return env.result.structuredContent;
  const text = env.result.content?.find((c) => c.type === "text" && c.text)?.text;
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

export function normalizeStreams(
  rawList: unknown[],
  nowMs: number,
): LiveStream[] {
  const out: LiveStream[] = [];
  for (const item of rawList.slice(0, 12)) {
    const parsed = rawStreamSchema.safeParse(item);
    if (!parsed.success) continue;
    const s = parsed.data;
    const watchUrl = safeNewTvWatchUrl("https://newtv.dev/w/" + s.id);
    if (!watchUrl) continue;
    const project = safeClip(s.project, 76, "Live Agent Run");
    const agentName = safeClip(s.agent?.name, 60, "Autonomous Agent");
    const agentFamily = s.agent?.family
      ? safeClip(s.agent.family, 30, "") || null
      : null;
    const stepCount = s.stepCount ?? 0;
    const checksPassed = s.checks?.passed ?? 0;
    const checksFailed = s.checks?.failed ?? 0;
    out.push(
      liveStreamSchema.parse({
        id: s.id,
        project,
        goal: safeClip(s.goal, 160, "Autonomous coding session"),
        agentName,
        agentFamily,
        stepCount,
        lastStep: safeClip(s.lastStep, 160, "Streaming live steps"),
        checksPassed,
        checksFailed,
        watching: s.watching ?? 0,
        quietSeconds: s.quietSeconds ?? 0,
        watchUrl,
        proposals: buildStreamProposals(
          { id: s.id, project, stepCount, checksPassed, checksFailed },
          nowMs,
        ),
      }),
    );
  }
  return out;
}

export function fixtureStreams(nowMs = Date.now()): StreamsResponse {
  const streams = normalizeStreams(
    [
      {
        id: "demo-stream-predicttv",
        project: "PredictTV (Demo Snapshot)",
        goal: "Build an interactive two-sided paper prediction exchange with deterministic settlement.",
        agent: { name: "Antigravity", family: "gemini" },
        stepCount: 420,
        lastStep: "Running vitest unit suite & production build checks.",
        checks: { passed: 40, failed: 1 },
        quietSeconds: 14,
        watching: 2,
      },
      {
        id: "demo-stream-builder",
        project: "Autonomous CI Fixer (Demo)",
        goal: "Diagnose a failing TypeScript build and verify regression tests pass.",
        agent: { name: "Coding Agent", family: "claude" },
        stepCount: 118,
        lastStep: "Fixing failing unit test assertion before re-running build.",
        checks: { passed: 14, failed: 3 },
        quietSeconds: 22,
        watching: 1,
      },
    ],
    nowMs,
  );
  return streamsResponseSchema.parse({
    mode: "fixture",
    fetchedAt: new Date(nowMs).toISOString(),
    streams,
  });
}

let cachedLive: { expires: number; data: StreamsResponse } | null = null;

export async function fetchLiveNewTvStreams(options: {
  mcpUrl?: string;
  allowLoopback?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => number;
  bypassCache?: boolean;
} = {}): Promise<StreamsResponse> {
  const clock = options.now ?? Date.now;
  const nowMs = clock();
  if (!options.bypassCache && cachedLive && cachedLive.expires > nowMs) {
    return cachedLive.data;
  }
  const url = mcpEndpointFor(
    options.mcpUrl ?? process.env.NEWTV_MCP_URL ?? NEWTV_DEFAULT_MCP_URL,
    options.allowLoopback ?? false,
  );
  const fetchFn = options.fetchImpl ?? fetch;
  const response = await fetchFn(url, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: randomUUID(),
      method: "tools/call",
      params: { name: "live_streams", arguments: {} },
    }),
  });
  if (!response.ok) throw Error("NEWTV_STREAMS_HTTP_" + response.status);
  const text = await response.text();
  if (text.length > 256_000) throw Error("Oversize live_streams response");
  const payload = parseMcpPayload(text);
  const rawList = Array.isArray(payload.live) ? payload.live : [];
  const data = streamsResponseSchema.parse({
    mode: "live",
    fetchedAt: new Date(nowMs).toISOString(),
    streams: normalizeStreams(rawList, nowMs),
  });
  if (!options.bypassCache) {
    cachedLive = { expires: nowMs + 15000, data };
  }
  return data;
}

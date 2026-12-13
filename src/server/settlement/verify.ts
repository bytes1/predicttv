import { z } from "zod";
import { feed, history, type Rule } from "../../shared/episode";
import {
  launchSchema,
  resolutionSchema,
  type CancelPolicy,
  type EvidenceReason,
  type Launch,
  type Resolution,
} from "../../shared/market";
import { proposal } from "../agents/episode";
import { checkSource, digest, readJson } from "../agents/source";
import {
  compareDecimal,
  compareThreshold,
  fluxWattsToNanoRoundHalfUp,
} from "./decimal";

export const OBSERVATION_GRACE_MS = 5 * 60 * 1000;
const RECENT_FEED_MAX_AGE_MS = 5.5 * 60 * 60 * 1000;

export const PUBLISHED_CANCELLATION_POLICY =
  "Authorized operator cancellation applies only when official observation evidence is unavailable or disputed under the immutable rule, paying 50 ticks per YES and NO share.";

const observationRowSchema = z.object({
  time_tag: z.iso.datetime(),
  satellite: z.int().positive(),
  flux: z.union([
    z.number().positive().max(0.01),
    z.string().regex(/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/),
  ]),
  energy: z.literal("0.1-0.8nm"),
  electron_contaminaton: z.literal(false),
});

export interface ParsedFeed {
  rows: Map<number, { satellite: number; flux: string | number }>;
  conflicts: Set<number>;
  minTime: number | null;
  maxTime: number | null;
}

export function extractExactReadings(data: unknown, cutoff: number): ParsedFeed {
  const rows = new Map<number, { satellite: number; flux: string | number }>();
  const conflicts = new Set<number>();
  let minTime: number | null = null;
  let maxTime: number | null = null;
  const items = z.array(z.unknown()).max(4000).safeParse(data);
  if (!items.success) return { rows, conflicts, minTime, maxTime };
  for (const item of items.data) {
    const parsed = observationRowSchema.safeParse(item);
    if (!parsed.success) continue;
    const t = Date.parse(parsed.data.time_tag);
    if (Number.isNaN(t) || t % 60000 !== 0) continue;
    if (t + 60000 > cutoff) continue;
    try {
      if (
        compareDecimal(parsed.data.flux, "0") <= 0 ||
        compareDecimal(parsed.data.flux, "0.01") > 0
      ) {
        continue;
      }
    } catch {
      continue;
    }
    if (minTime === null || t < minTime) minTime = t;
    if (maxTime === null || t > maxTime) maxTime = t;
    if (rows.has(t)) {
      conflicts.add(t);
      continue;
    }
    rows.set(t, { satellite: parsed.data.satellite, flux: parsed.data.flux });
  }
  return { rows, conflicts, minTime, maxTime };
}

export type RuleCheck =
  | { ok: true; rule: Rule; ruleHash: string }
  | { ok: false; ruleHash: string; observationTime: string; threshold: number };

export function revalidateRule(input: Launch): RuleCheck {
  const parsed = launchSchema.safeParse(input);
  const fallbackHash = digest({
    id: input.id,
    question: input.question,
    closeAt: input.closeAt,
  });
  const fallbackObs = new Date(Date.parse(input.closeAt) + 60000).toISOString();
  if (!parsed.success || !parsed.data.episode) {
    return {
      ok: false,
      ruleHash: fallbackHash,
      observationTime: fallbackObs,
      threshold: 1,
    };
  }
  const spec = parsed.data;
  const e = spec.episode!;
  try {
    const sourceSeen = Date.parse(e.source.retrievedAt);
    checkSource(e.source, sourceSeen);
    const closeMs = Date.parse(spec.closeAt);
    const obsMs = Date.parse(e.rule.observationTime);
    if (
      closeMs % 60000 !== 0 ||
      sourceSeen > closeMs ||
      obsMs !== closeMs + 60000 ||
      e.rule.closeAt !== spec.closeAt ||
      e.rule.satellite !== e.source.satellite
    ) {
      return {
        ok: false,
        ruleHash: e.ruleHash,
        observationTime: e.rule.observationTime,
        threshold: e.rule.threshold,
      };
    }
    if (spec.fixture) {
      if (e.rule.provider !== "Fixture" || e.rule.url !== null || e.source.url !== null) {
        return {
          ok: false,
          ruleHash: e.ruleHash,
          observationTime: e.rule.observationTime,
          threshold: e.rule.threshold,
        };
      }
    } else if (
      e.rule.provider !== "NOAA SWPC" ||
      e.rule.url !== history ||
      e.source.url !== feed
    ) {
      return {
        ok: false,
        ruleHash: e.ruleHash,
        observationTime: e.rule.observationTime,
        threshold: e.rule.threshold,
      };
    }
    const rebuilt = proposal(e.source, e.rule.threshold, spec.closeAt);
    if (
      rebuilt.ruleHash !== e.ruleHash ||
      digest(e.rule) !== e.ruleHash ||
      rebuilt.question !== spec.question ||
      e.Bull.sourceId !== e.source.hash ||
      e.Bear.sourceId !== e.source.hash
    ) {
      return {
        ok: false,
        ruleHash: e.ruleHash,
        observationTime: e.rule.observationTime,
        threshold: e.rule.threshold,
      };
    }
    return { ok: true, rule: e.rule, ruleHash: e.ruleHash };
  } catch {
    return {
      ok: false,
      ruleHash: e.ruleHash,
      observationTime: e.rule.observationTime,
      threshold: e.rule.threshold,
    };
  }
}

export type VerificationResult =
  | { status: "PENDING"; retryAt: number }
  | { status: "WAIT"; retryAt: number }
  | { status: "RESOLVED" | "DISPUTED"; resolution: Resolution };

function makeResolution(params: {
  spec: Launch;
  outcome: "YES" | "NO" | "DISPUTED";
  reason: EvidenceReason;
  ruleHash: string;
  observationTime: string;
  threshold: number;
  satellite: number | null;
  observedAt: string | null;
  retrievedAt: string;
  observedRaw: string | null;
  observedValue: number | null;
  now: number;
}): Resolution {
  const { spec, outcome, reason, ruleHash } = params;
  const verified = !spec.fixture && (outcome === "YES" || outcome === "NO");
  const testResult = spec.fixture;
  const evidenceCore = {
    provider: spec.fixture ? ("Fixture" as const) : ("NOAA SWPC" as const),
    sourceUrl: spec.fixture ? null : history,
    satellite: params.satellite,
    observationTime: params.observationTime,
    observedAt: params.observedAt,
    retrievedAt: params.retrievedAt,
    observedRaw: params.observedRaw,
    observedValue: params.observedValue,
    threshold: params.threshold,
    comparison: ">=" as const,
    unit: "nW/m²" as const,
    precision: "nearest integer, half up" as const,
    windowSeconds: 60 as const,
    ruleHash,
    reason,
    verified,
    testResult,
    policyReason: null,
  };
  return resolutionSchema.parse({
    outcome,
    verifierType: spec.fixture ? "FIXTURE_TEST" : "NOAA_SWPC_VERIFIED",
    verifiedAt: new Date(params.now).toISOString(),
    ruleHash,
    evidence: {
      ...evidenceCore,
      evidenceHash: digest({ outcome, ...evidenceCore }),
    },
  });
}

export function evaluateFeeds(
  spec: Launch,
  recentData: unknown,
  archiveData: unknown,
  retrievedAt: number,
  now: number,
  finalAttempt = true,
): VerificationResult {
  const checked = revalidateRule(spec);
  const retrievedIso = new Date(retrievedAt).toISOString();
  if (!checked.ok) {
    return {
      status: "DISPUTED",
      resolution: makeResolution({
        spec,
        outcome: "DISPUTED",
        reason: "RULE_MISMATCH",
        ruleHash: checked.ruleHash,
        observationTime: checked.observationTime,
        threshold: checked.threshold,
        satellite: spec.episode?.rule.satellite ?? null,
        observedAt: null,
        retrievedAt: retrievedIso,
        observedRaw: null,
        observedValue: null,
        now,
      }),
    };
  }
  const { rule, ruleHash } = checked;
  const obsTime = Date.parse(rule.observationTime);
  const obsCompleteAt = obsTime + rule.windowSeconds * 1000;
  if (now < obsCompleteAt) {
    return { status: "PENDING", retryAt: obsCompleteAt };
  }
  if (retrievedAt < obsCompleteAt || retrievedAt > now) {
    return {
      status: "DISPUTED",
      resolution: makeResolution({
        spec,
        outcome: "DISPUTED",
        reason: "STALE_EVIDENCE",
        ruleHash,
        observationTime: rule.observationTime,
        threshold: rule.threshold,
        satellite: rule.satellite,
        observedAt: null,
        retrievedAt: retrievedIso,
        observedRaw: null,
        observedValue: null,
        now,
      }),
    };
  }
  const recent = extractExactReadings(recentData, retrievedAt);
  const archive = extractExactReadings(archiveData, retrievedAt);
  if (recent.conflicts.has(obsTime) || archive.conflicts.has(obsTime)) {
    return {
      status: "DISPUTED",
      resolution: makeResolution({
        spec,
        outcome: "DISPUTED",
        reason: "CONTRADICTORY_EVIDENCE",
        ruleHash,
        observationTime: rule.observationTime,
        threshold: rule.threshold,
        satellite: rule.satellite,
        observedAt: rule.observationTime,
        retrievedAt: retrievedIso,
        observedRaw: null,
        observedValue: null,
        now,
      }),
    };
  }
  const r = recent.rows.get(obsTime);
  const a = archive.rows.get(obsTime);
  if (r && a) {
    if (r.satellite !== a.satellite || compareDecimal(r.flux, a.flux) !== 0) {
      return {
        status: "DISPUTED",
        resolution: makeResolution({
          spec,
          outcome: "DISPUTED",
          reason: "CONTRADICTORY_EVIDENCE",
          ruleHash,
          observationTime: rule.observationTime,
          threshold: rule.threshold,
          satellite: rule.satellite,
          observedAt: rule.observationTime,
          retrievedAt: retrievedIso,
          observedRaw: null,
          observedValue: null,
          now,
        }),
      };
    }
  }
  const needRecent =
    now - obsTime <= RECENT_FEED_MAX_AGE_MS ||
    (recent.minTime !== null && recent.minTime <= obsTime);
  const missingRecent = needRecent && !r;
  const missingArchive = !a;
  if (missingRecent || missingArchive) {
    const latestValues = [recent.maxTime, archive.maxTime].filter(
      (v): v is number => v !== null,
    );
    const latestTime = latestValues.length ? Math.max(...latestValues) : null;
    if (
      !finalAttempt &&
      now < obsCompleteAt + OBSERVATION_GRACE_MS &&
      (latestTime === null || latestTime <= obsTime)
    ) {
      return {
        status: "WAIT",
        retryAt: Math.min(now + 15000, obsCompleteAt + OBSERVATION_GRACE_MS),
      };
    }
    const oneHasItAndOtherMovedPast =
      (!!r && !a && archive.maxTime !== null && archive.maxTime > obsTime) ||
      (!!a && !r && needRecent && recent.maxTime !== null && recent.maxTime > obsTime);
    const isStale =
      latestTime !== null &&
      ((needRecent && recent.maxTime !== null && recent.maxTime < obsTime) ||
        (archive.maxTime !== null && archive.maxTime < obsTime));
    const reason: EvidenceReason = oneHasItAndOtherMovedPast
      ? "CONTRADICTORY_EVIDENCE"
      : isStale
        ? "STALE_EVIDENCE"
        : "MISSING_DATA";
    return {
      status: "DISPUTED",
      resolution: makeResolution({
        spec,
        outcome: "DISPUTED",
        reason,
        ruleHash,
        observationTime: rule.observationTime,
        threshold: rule.threshold,
        satellite: rule.satellite,
        observedAt: latestTime !== null ? new Date(latestTime).toISOString() : null,
        retrievedAt: retrievedIso,
        observedRaw: null,
        observedValue: null,
        now,
      }),
    };
  }
  const reading = a!;
  if (reading.satellite !== rule.satellite) {
    return {
      status: "DISPUTED",
      resolution: makeResolution({
        spec,
        outcome: "DISPUTED",
        reason: "CONTRADICTORY_EVIDENCE",
        ruleHash,
        observationTime: rule.observationTime,
        threshold: rule.threshold,
        satellite: reading.satellite,
        observedAt: rule.observationTime,
        retrievedAt: retrievedIso,
        observedRaw: null,
        observedValue: null,
        now,
      }),
    };
  }
  let rawNano: string;
  let rounded: number;
  try {
    ({ rawNano, rounded } = fluxWattsToNanoRoundHalfUp(reading.flux));
  } catch {
    return {
      status: "DISPUTED",
      resolution: makeResolution({
        spec,
        outcome: "DISPUTED",
        reason: "CONTRADICTORY_EVIDENCE",
        ruleHash,
        observationTime: rule.observationTime,
        threshold: rule.threshold,
        satellite: reading.satellite,
        observedAt: rule.observationTime,
        retrievedAt: retrievedIso,
        observedRaw: null,
        observedValue: null,
        now,
      }),
    };
  }
  const wins = compareThreshold(rounded, rule.threshold, rule.comparison);
  return {
    status: "RESOLVED",
    resolution: makeResolution({
      spec,
      outcome: wins ? "YES" : "NO",
      reason: wins ? "OBSERVED_AT_OR_ABOVE" : "OBSERVED_BELOW",
      ruleHash,
      observationTime: rule.observationTime,
      threshold: rule.threshold,
      satellite: reading.satellite,
      observedAt: rule.observationTime,
      retrievedAt: retrievedIso,
      observedRaw: rawNano,
      observedValue: rounded,
      now,
    }),
  };
}

export async function verifyLiveObservation(
  spec: Launch,
  now = Date.now(),
  options: {
    fetcher?: (url: string) => Promise<unknown>;
    finalAttempt?: boolean;
    retrievedAt?: number;
  } = {},
): Promise<VerificationResult> {
  const checked = revalidateRule(spec);
  if (!checked.ok) {
    return evaluateFeeds(spec, [], [], now, now, true);
  }
  const obsTime = Date.parse(checked.rule.observationTime);
  const obsCompleteAt = obsTime + checked.rule.windowSeconds * 1000;
  if (now < obsCompleteAt) {
    return { status: "PENDING", retryAt: obsCompleteAt };
  }
  const finalAttempt =
    options.finalAttempt ?? now >= obsCompleteAt + OBSERVATION_GRACE_MS;
  const load =
    options.fetcher ??
    (async (url: string) =>
      readJson(
        await fetch(url, {
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
        }),
        1200000,
      ));
  try {
    const [recent, archive] = await Promise.all([load(feed), load(history)]);
    const retrievedAt = options.retrievedAt ?? Math.max(now, Date.now());
    const effectiveNow = Math.max(now, retrievedAt);
    return evaluateFeeds(
      spec,
      recent,
      archive,
      retrievedAt,
      effectiveNow,
      finalAttempt,
    );
  } catch {
    if (!finalAttempt && now < obsCompleteAt + OBSERVATION_GRACE_MS) {
      return {
        status: "WAIT",
        retryAt: Math.min(now + 15000, obsCompleteAt + OBSERVATION_GRACE_MS),
      };
    }
    return {
      status: "DISPUTED",
      resolution: makeResolution({
        spec,
        outcome: "DISPUTED",
        reason: "MISSING_DATA",
        ruleHash: checked.ruleHash,
        observationTime: checked.rule.observationTime,
        threshold: checked.rule.threshold,
        satellite: checked.rule.satellite,
        observedAt: null,
        retrievedAt: new Date(now).toISOString(),
        observedRaw: null,
        observedValue: null,
        now,
      }),
    };
  }
}

export function buildCancellationResolution(
  spec: Launch,
  policyReason: CancelPolicy,
  now = Date.now(),
): Resolution {
  const checked = revalidateRule(spec);
  const ruleHash = checked.ruleHash;
  const observationTime = checked.ok
    ? checked.rule.observationTime
    : checked.observationTime;
  const threshold = checked.ok ? checked.rule.threshold : checked.threshold;
  const satellite = checked.ok
    ? checked.rule.satellite
    : (spec.episode?.rule.satellite ?? null);
  const retrievedIso = new Date(now).toISOString();
  const evidenceCore = {
    provider: spec.fixture ? ("Fixture" as const) : ("NOAA SWPC" as const),
    sourceUrl: spec.fixture ? null : history,
    satellite,
    observationTime,
    observedAt: null,
    retrievedAt: retrievedIso,
    observedRaw: null,
    observedValue: null,
    threshold,
    comparison: ">=" as const,
    unit: "nW/m²" as const,
    precision: "nearest integer, half up" as const,
    windowSeconds: 60 as const,
    ruleHash,
    reason: "AUTHORIZED_CANCELLATION" as const,
    verified: false,
    testResult: spec.fixture,
    policyReason,
  };
  return resolutionSchema.parse({
    outcome: "CANCELLED",
    verifierType: "POLICY_CANCELLATION",
    verifiedAt: retrievedIso,
    ruleHash,
    evidence: {
      ...evidenceCore,
      evidenceHash: digest({ outcome: "CANCELLED", ...evidenceCore }),
    },
  });
}

export interface FixtureObservationInput {
  observedFlux?: string | number;
  archiveFlux?: string | number;
  satellite?: number;
  observationTime?: string;
  retrievedAt?: number;
  missing?: boolean;
  stale?: boolean;
  contradictory?: boolean;
}

export function evaluateFixtureObservation(
  spec: Launch,
  input: FixtureObservationInput,
  now?: number,
): Resolution {
  const checked = revalidateRule(spec);
  const obsMs = Date.parse(
    checked.ok ? checked.rule.observationTime : checked.observationTime,
  );
  const completeMs = obsMs + 60000;
  const effectiveNow = now ?? completeMs + OBSERVATION_GRACE_MS;
  const retrievedAt = input.retrievedAt ?? effectiveNow;
  if (!checked.ok) {
    const result = evaluateFeeds(spec, [], [], retrievedAt, effectiveNow, true);
    if (result.status !== "DISPUTED") throw Error("Expected rule dispute");
    return result.resolution;
  }
  const { rule } = checked;
  if (input.missing) {
    const later = new Date(obsMs + 60000).toISOString();
    const feedRows = [
      {
        time_tag: later,
        satellite: rule.satellite,
        flux: 5.2e-7,
        energy: "0.1-0.8nm",
        electron_contaminaton: false,
      },
    ];
    const result = evaluateFeeds(
      spec,
      feedRows,
      feedRows,
      retrievedAt,
      effectiveNow,
      true,
    );
    if (result.status !== "DISPUTED") throw Error("Expected missing dispute");
    return result.resolution;
  }
  if (input.stale) {
    const earlier = new Date(obsMs - 60000).toISOString();
    const feedRows = [
      {
        time_tag: earlier,
        satellite: rule.satellite,
        flux: input.observedFlux ?? "5.2e-7",
        energy: "0.1-0.8nm",
        electron_contaminaton: false,
      },
    ];
    const result = evaluateFeeds(
      spec,
      feedRows,
      feedRows,
      retrievedAt,
      effectiveNow,
      true,
    );
    if (result.status !== "DISPUTED") throw Error("Expected stale dispute");
    return result.resolution;
  }
  const timeTag = input.observationTime ?? rule.observationTime;
  const sat = input.satellite ?? rule.satellite;
  const flux = input.observedFlux ?? "5.2e-7";
  const recentRows = [
    {
      time_tag: timeTag,
      satellite: sat,
      flux,
      energy: "0.1-0.8nm",
      electron_contaminaton: false,
    },
  ];
  const archiveRows = [
    {
      time_tag: timeTag,
      satellite: sat,
      flux: input.contradictory ? "5.25e-7" : (input.archiveFlux ?? flux),
      energy: "0.1-0.8nm",
      electron_contaminaton: false,
    },
  ];
  const result = evaluateFeeds(
    spec,
    recentRows,
    archiveRows,
    retrievedAt,
    effectiveNow,
    true,
  );
  if (result.status === "PENDING" || result.status === "WAIT") {
    throw Error("Observation window incomplete");
  }
  return result.resolution;
}

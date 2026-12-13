import { z } from "zod";
import {
  episodeSchema,
  history,
  ruleSchema,
  forecastSchema,
  type Source,
  type Episode,
} from "../../shared/episode";
import type { Launch } from "../../shared/market";
import { checkSource, digest, sourceAt } from "./source";

export const roles = [
  "Scout",
  "Athena",
  "Forge",
  "Review",
  "Bull",
  "Bear",
] as const;
export type Role = (typeof roles)[number];
const ref = z.string().regex(/^[a-f0-9]{64}$/);
export const decisions = {
  Scout: z.strictObject({ sourceId: ref, select: z.boolean() }),
  Athena: z.strictObject({
    sourceId: ref,
    trend: z.enum(["higher", "lower", "unchanged"]),
  }),
  Forge: z.strictObject({ sourceId: ref, threshold: z.int().positive() }),
  Review: z.strictObject({
    sourceId: ref,
    reviewer: z.literal("Athena"),
    approve: z.boolean(),
  }),
  Bull: forecastSchema,
  Bear: forecastSchema,
};
export function proposal(s: Source, threshold: number, closeAt: string) {
  const samples = s.samples;
  if (!samples.includes(threshold)) throw Error("Unsupported threshold");
  const rule = ruleSchema.parse({
    provider: s.url ? "NOAA SWPC" : "Fixture",
    url: s.url ? history : null,
    metric: "GOES 0.1–0.8 nm flux",
    unit: "nW/m²",
    precision: "nearest integer, half up",
    satellite: s.satellite,
    comparison: ">=",
    threshold,
    closeAt,
    observationTime: new Date(Date.parse(closeAt) + 60000).toISOString(),
    windowSeconds: 60,
    missingPolicy: "DISPUTED",
  });
  const question =
    "Will solar X-ray flux reach at least " +
    threshold +
    " nW/m² at " +
    rule.observationTime.slice(11, 16) +
    " UTC?";
  return { rule, question, ruleHash: digest(rule) };
}
export function validate(role: Role, input: unknown, s: Source) {
  const d = decisions[role].parse(input);
  if (d.sourceId !== s.hash) throw Error("Missing source");
  if (
    "trend" in d &&
    d.trend !==
      (s.samples[2] > s.samples[0]
        ? "higher"
        : s.samples[2] < s.samples[0]
          ? "lower"
          : "unchanged")
  )
    throw Error("Unsupported summary");
  if ("threshold" in d && !s.samples.includes(d.threshold))
    throw Error("Unsupported threshold");
  return d;
}
export function assemble(
  id: string,
  source: Source,
  closeAt: string,
  answers: Record<string, unknown>,
  now: number,
): Launch {
  const s = checkSource(source, now);
  if (
    Date.parse(closeAt) <= now ||
    Date.parse(closeAt) % 60000 ||
    Date.parse(closeAt) - now > (s.url ? 10 : 1441) * 60000
  )
    throw Error("Invalid deadline");
  for (const role of roles) validate(role, answers[role], s);
  if (
    !decisions.Scout.parse(answers.Scout).select ||
    !decisions.Review.parse(answers.Review).approve
  )
    throw Error("Rejected");
  const { rule, question, ruleHash } = proposal(
    s,
    decisions.Forge.parse(answers.Forge).threshold,
    closeAt,
  );
  const trend = decisions.Athena.parse(answers.Athena).trend;
  const episode = episodeSchema.parse({
    source: s,
    rule,
    ruleHash,
    summary:
      "Flux ended " +
      trend +
      " across the sample: " +
      s.samples.join(" → ") +
      " nW/m².",
    reviewer: "Athena",
    Bull: answers.Bull,
    Bear: answers.Bear,
  });
  return {
    id,
    closeAt,
    question,
    fixture: !s.url,
    pairs: 100,
    yes: 56,
    no: 47,
    episode,
  };
}
export function verifyLaunch(spec: Launch, now: number) {
  const e = spec.episode;
  if (!e || spec.fixture || !e.source.url)
    throw Error("Reviewed live source required");
  const s = checkSource(e.source, now);
  const p = proposal(s, e.rule.threshold, spec.closeAt);
  if (
    e.ruleHash !== p.ruleHash ||
    digest(e.rule) !== p.ruleHash ||
    p.question !== spec.question ||
    Date.parse(spec.closeAt) <= now ||
    Date.parse(spec.closeAt) - now > 600000 ||
    Date.parse(spec.closeAt) % 60000 ||
    e.Bull.sourceId !== s.hash ||
    e.Bear.sourceId !== s.hash
  )
    throw Error("Rule mismatch");
}
export function demo(id: string, now = Date.now()) {
  const minute = Math.floor(now / 60000) * 60000;
  const source = sourceAt(minute - 60000, now, 18, [480, 501, 520], true);
  const sourceId = source.hash;
  return assemble(
    id,
    source,
    new Date(minute + 86400000).toISOString(),
    {
      Scout: { sourceId, select: true },
      Athena: { sourceId, trend: "higher" },
      Forge: { sourceId, threshold: 520 },
      Review: { sourceId, reviewer: "Athena", approve: true },
      Bull: { sourceId, probability: 64, reason: "momentum", buy: null },
      Bear: { sourceId, probability: 38, reason: "reversion", buy: null },
    },
    now,
  );
}
export function agentOrder(id: string, f: Episode["Bull"]) {
  return f.buy
    ? {
        marketId: id,
        side: "BUY" as const,
        tif: f.buy.tif ?? ("IOC" as const),
        outcome: f.buy.outcome,
        quantity: f.buy.quantity,
        limitTick: f.buy.limitTick,
      }
    : null;
}

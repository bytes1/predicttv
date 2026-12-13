import { z } from "zod";
import { utc } from "./contracts";

export const streamMarketKindSchema = z.enum([
  "NEXT_CHECK_PASS",
  "ERROR_RECOVERY",
  "STEP_MILESTONE",
]);

export const streamRuleSchema = z.strictObject({
  kind: streamMarketKindSchema,
  streamId: z.string().min(1).max(64),
  baselinePassed: z.int().nonnegative(),
  baselineFailed: z.int().nonnegative(),
  baselineSteps: z.int().nonnegative(),
  targetSteps: z.int().positive().nullable(),
  deadlineAt: utc,
});

export const streamProposalSchema = z.strictObject({
  id: z.string().min(1).max(128),
  kind: streamMarketKindSchema,
  question: z.string().min(1).max(200),
  resolutionCopy: z.string().min(1).max(240),
  historicalYesPct: z.int().min(1).max(99).nullable(),
  rule: streamRuleSchema,
});

export const liveStreamSchema = z.strictObject({
  id: z.string().min(1).max(64),
  project: z.string().min(1).max(80),
  goal: z.string().max(180),
  agentName: z.string().min(1).max(64),
  agentFamily: z.string().max(32).nullable(),
  stepCount: z.int().nonnegative(),
  lastStep: z.string().max(180),
  checksPassed: z.int().nonnegative(),
  checksFailed: z.int().nonnegative(),
  watching: z.int().nonnegative(),
  quietSeconds: z.int().nonnegative(),
  watchUrl: z.url(),
  proposals: z.array(streamProposalSchema).max(3),
});

export const streamsResponseSchema = z.strictObject({
  mode: z.enum(["fixture", "live"]),
  fetchedAt: utc,
  streams: z.array(liveStreamSchema).max(12),
});

export const streamVerificationSchema = z.strictObject({
  streamId: z.string().min(1).max(64),
  status: z.enum(["PENDING", "YES", "NO", "DISPUTED"]),
  reason: z.string().min(1).max(200),
  checkedAt: utc,
  currentPassed: z.int().nonnegative().nullable(),
  currentFailed: z.int().nonnegative().nullable(),
  currentSteps: z.int().nonnegative().nullable(),
});

export type StreamMarketKind = z.infer<typeof streamMarketKindSchema>;
export type StreamRule = z.infer<typeof streamRuleSchema>;
export type StreamProposal = z.infer<typeof streamProposalSchema>;
export type LiveStream = z.infer<typeof liveStreamSchema>;
export type StreamsResponse = z.infer<typeof streamsResponseSchema>;
export type StreamVerification = z.infer<typeof streamVerificationSchema>;

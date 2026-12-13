import { z } from "zod";
import { ticks, utc } from "./contracts";
import { episodeSchema, history } from "./episode";

const outcome = z.enum(["YES", "NO"]);
const price = z.int().min(1).max(99);
const size = z.int().positive().max(1000);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const marketStateSchema = z.enum([
  "OPEN",
  "CLOSED",
  "DISPUTED",
  "RESOLVED",
  "CANCELLED",
]);
export const resolutionOutcomeSchema = z.enum([
  "YES",
  "NO",
  "CANCELLED",
  "DISPUTED",
]);
export const verifierTypeSchema = z.enum([
  "NOAA_SWPC_VERIFIED",
  "POLICY_CANCELLATION",
  "FIXTURE_TEST",
]);
export const cancelPolicySchema = z.enum([
  "SOURCE_UNAVAILABLE",
  "DISPUTE_UNRESOLVABLE",
  "OPERATOR_EMERGENCY",
]);
export const evidenceReasonSchema = z.enum([
  "OBSERVED_AT_OR_ABOVE",
  "OBSERVED_BELOW",
  "MISSING_DATA",
  "STALE_EVIDENCE",
  "CONTRADICTORY_EVIDENCE",
  "RULE_MISMATCH",
  "AUTHORIZED_CANCELLATION",
]);
export const evidenceSchema = z.strictObject({
  provider: z.enum(["NOAA SWPC", "Fixture"]),
  sourceUrl: z.literal(history).nullable(),
  satellite: z.int().positive().nullable(),
  observationTime: utc,
  observedAt: utc.nullable(),
  retrievedAt: utc,
  observedRaw: z.string().max(64).nullable(),
  observedValue: z.int().positive().nullable(),
  threshold: z.int().positive(),
  comparison: z.literal(">="),
  unit: z.literal("nW/m²"),
  precision: z.literal("nearest integer, half up"),
  windowSeconds: z.literal(60),
  ruleHash: hash,
  evidenceHash: hash,
  reason: evidenceReasonSchema,
  verified: z.boolean(),
  testResult: z.boolean(),
  policyReason: cancelPolicySchema.nullable(),
});
export const resolutionSchema = z.strictObject({
  outcome: resolutionOutcomeSchema,
  verifierType: verifierTypeSchema,
  verifiedAt: utc,
  ruleHash: hash,
  evidence: evidenceSchema,
});
export const redemptionSchema = z.strictObject({
  outcome: z.enum(["YES", "NO", "CANCELLED"]),
  payoutTicks: ticks,
  yesBurned: z.int().nonnegative(),
  noBurned: z.int().nonnegative(),
  costTicks: ticks,
  settledAt: utc,
});
export const buySchema = z.strictObject({
  marketId: z.uuid(),
  outcome,
  side: z.literal("BUY"),
  tif: z.literal("IOC"),
  quantity: size,
  limitTick: price,
});
export const launchSchema = z.strictObject({
  episode: episodeSchema.optional(),
  id: z.uuid(),
  question: z.string().trim().min(1).max(200),
  closeAt: utc,
  fixture: z.boolean(),
  pairs: size,
  yes: price,
  no: price,
});
const ask = z.object({ price: price, quantity: size }).nullable();
export const marketStatsSchema = z.strictObject({
  participants: z.int().nonnegative(),
  trades: z.int().nonnegative(),
  volumeShares: z.int().nonnegative(),
  volumeTicks: ticks,
});
export const executedOrderSchema = z.strictObject({
  id: z.uuid(),
  outcome,
  quantity: size,
  priceTick: price,
  costTicks: ticks,
  createdAt: utc,
});
export const marketSchema = z
  .object({
    episode: episodeSchema.optional(),
    id: z.uuid(),
    question: z.string(),
    closeAt: utc,
    observationAt: utc.nullable(),
    fixture: z.boolean(),
    state: marketStateSchema,
    open: z.boolean(),
    YES: ask,
    NO: ask,
    stats: marketStatsSchema,
    resolution: resolutionSchema.nullable(),
  })
  .nullable();
export const positionSchema = z.object({
  YES: z.int().nonnegative(),
  NO: z.int().nonnegative(),
  redemption: redemptionSchema.nullable().optional(),
  orders: z.array(executedOrderSchema).optional(),
});
export const receiptSchema = z.object({
  orderId: z.uuid(),
  outcome,
  filled: z.int().nonnegative(),
  cancelled: z.int().nonnegative(),
  price: price.nullable(),
  costTicks: ticks,
  reason: z.enum(["CAP", "EMPTY", "FUNDS", "PARTIAL", "FILLED"]),
});
export type MarketState = z.infer<typeof marketStateSchema>;
export type ResolutionOutcome = z.infer<typeof resolutionOutcomeSchema>;
export type VerifierType = z.infer<typeof verifierTypeSchema>;
export type CancelPolicy = z.infer<typeof cancelPolicySchema>;
export type EvidenceReason = z.infer<typeof evidenceReasonSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;
export type Resolution = z.infer<typeof resolutionSchema>;
export type Redemption = z.infer<typeof redemptionSchema>;
export type Buy = z.infer<typeof buySchema>;
export type Launch = z.infer<typeof launchSchema>;
export type Market = z.infer<typeof marketSchema>;
export type Receipt = z.infer<typeof receiptSchema>;
export type Position = z.infer<typeof positionSchema>;
export type MarketStats = z.infer<typeof marketStatsSchema>;
export type ExecutedOrder = z.infer<typeof executedOrderSchema>;

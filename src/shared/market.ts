import { z } from "zod";
import { ticks, utc } from "./contracts";
import {episodeSchema} from "./episode";

const outcome = z.enum(["YES", "NO"]);
const price = z.int().min(1).max(99);
const size = z.int().positive().max(1000);
export const buySchema = z.strictObject({
  marketId: z.uuid(),
  outcome,
  side: z.literal("BUY"),
  tif: z.literal("IOC"),
  quantity: size,
  limitTick: price,
});
export const launchSchema = z.strictObject({
  episode:episodeSchema.optional(),
  id: z.uuid(),
  question: z.string().trim().min(1).max(200),
  closeAt: utc,
  fixture: z.boolean(),
  pairs: size,
  yes: price,
  no: price,
});
const ask = z.object({ price: price, quantity: size }).nullable();
export const marketSchema = z
  .object({
    episode:episodeSchema.optional(),
    id: z.uuid(),
    question: z.string(),
    closeAt: utc,
    observationAt: utc.nullable(),
    fixture: z.boolean(),
    open: z.boolean(),
    YES: ask,
    NO: ask,
  })
  .nullable();
export const positionSchema = z.object({
  YES: z.int().nonnegative(),
  NO: z.int().nonnegative(),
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
export type Buy = z.infer<typeof buySchema>;
export type Launch = z.infer<typeof launchSchema>;
export type Market = z.infer<typeof marketSchema>;
export type Receipt = z.infer<typeof receiptSchema>;
export type Position = z.infer<typeof positionSchema>;

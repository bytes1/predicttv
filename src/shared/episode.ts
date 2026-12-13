import { z } from "zod";
export const feed =
  "https://services.swpc.noaa.gov/json/goes/primary/xrays-6-hour.json";
export const history =
  "https://services.swpc.noaa.gov/json/goes/primary/xrays-1-day.json";
const value = z.int().min(1).max(10000000);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const time = z.iso.datetime();
export const sourceSchema = z.strictObject({
  url: z.literal(feed).nullable(),
  publishedAt: time,
  retrievedAt: time,
  hash,
  satellite: z.int().positive(),
  samples: z.tuple([value, value, value]),
  excerpt: z.string().max(150),
});
export const ruleSchema = z.strictObject({
  provider: z.enum(["NOAA SWPC", "Fixture"]),
  url: z.literal(history).nullable(),
  metric: z.literal("GOES 0.1–0.8 nm flux"),
  unit: z.literal("nW/m²"),
  precision: z.literal("nearest integer, half up"),
  satellite: z.int().positive(),
  comparison: z.literal(">="),
  threshold: value,
  closeAt: time,
  observationTime: time,
  windowSeconds: z.literal(60),
  missingPolicy: z.literal("DISPUTED"),
});
export const forecastSchema = z
  .strictObject({
    sourceId: hash,
    probability: z.int().min(0).max(100).nullable(),
    reason: z.enum(["momentum", "reversion", "uncertain"]),
    buy: z
      .strictObject({
        outcome: z.enum(["YES", "NO"]),
        quantity: z.int().min(1).max(2),
        limitTick: z.int().min(1).max(65),
        tif: z.enum(["IOC", "GTC"]).optional(),
      })
      .nullable(),
  })
  .refine(
    (f) =>
      !f.buy ||
      (f.probability !== null &&
        (f.buy.outcome === "YES" ? f.probability : 100 - f.probability) >=
          f.buy.limitTick),
  );
export const agentTradeActionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("ABSTAIN"),
    reason: z.enum(["momentum", "reversion", "uncertain"]).optional(),
  }),
  z.strictObject({
    action: z.literal("PLACE"),
    side: z.enum(["BUY", "SELL"]),
    outcome: z.enum(["YES", "NO"]),
    tif: z.enum(["IOC", "GTC"]),
    quantity: z.int().min(1).max(5),
    limitTick: z.int().min(1).max(99),
  }),
  z.strictObject({
    action: z.literal("CANCEL"),
    orderId: z.uuid(),
  }),
]);
export type AgentTradeAction = z.infer<typeof agentTradeActionSchema>;
export const episodeSchema = z.strictObject({
  source: sourceSchema,
  rule: ruleSchema,
  ruleHash: hash,
  summary: z.string().max(160),
  reviewer: z.literal("Athena"),
  Bull: forecastSchema,
  Bear: forecastSchema,
});
export type Episode = z.infer<typeof episodeSchema>;
export type Source = Episode["source"];
export type Rule = Episode["rule"];

import { z } from "zod";

export const utc = z.iso.datetime().refine((value) => value.endsWith("Z"));
export const ticks = z
  .string()
  .regex(/^(0|[1-9]\d*)$/)
  .refine(
    (value) =>
      value.length < 19 ||
      (value.length === 19 && value <= "9223372036854775807"),
  );
export const statusSchema = z.strictObject({
  status: z.enum(["ok", "ready", "unavailable"]),
  mode: z.enum(["fixture", "live", "unconfigured"]),
});
export const accountSchema = z.strictObject({
  participantId: z.uuid(),
  availableTicks: ticks,
  reservedTicks: ticks,
});
export const eventSchema = z.strictObject({
  version: z.literal(1),
  id: ticks.refine((id) => id !== "0"),
  type: z.enum([
    "VISITOR_JOINED",
    "NEWS_DISCOVERED",
    "RESEARCH_DONE",
    "PROPOSAL_CREATED",
    "REVIEWED",
    "FORECAST_RECORDED",
    "MARKET_OPENED",
    "ORDER_PLACED",
    "ORDER_CANCELLED",
    "TRADE_EXECUTED",
    "SENTIMENT_SHIFT",
    "MARKET_CLOSED",
    "RESOLUTION_PENDING",
    "MARKET_RESOLVED",
    "AGENT_ERROR",
  ]),
  occurredAt: utc,
  actorPublicName: z.string().trim().min(1).max(48).nullable(),
  targetBuilding: z
    .enum(["newsroom", "observatory", "council", "exchange", "studio"])
    .nullable(),
  marketRef: z.uuid().nullable(),
  description: z.string().trim().min(1).max(240),
});
export type PublicEvent = z.infer<typeof eventSchema>;
export type Account = z.infer<typeof accountSchema>;
export type Status = z.infer<typeof statusSchema>;
export const citizens = [
  "Scout",
  "Athena",
  "Forge",
  "Bull",
  "Bear",
  "Maker",
  "Oracle",
  "Echo",
  "Sentinel",
] as const;
export const runtimeStateSchema = z.enum([
  "fixture",
  "live",
  "paused",
  "offline",
]);
export const agentPublicStatusSchema = z.enum([
  "inactive",
  "idle",
  "scanning",
  "researching",
  "proposing",
  "reviewing",
  "forecasted",
  "quoting",
  "verifying",
  "narrating",
]);
export const agentStatusSchema = z.strictObject({
  name: z.enum(citizens),
  enabled: z.boolean(),
  status: agentPublicStatusSchema,
  lastActionAt: utc.nullable(),
});
export const worldSchema = z.strictObject({
  mode: z.enum(["fixture", "live"]),
  runtimeState: runtimeStateSchema,
  connectedViewers: z.int().nonnegative(),
  broadcastWatchUrl: z.url().nullable(),
  cursor: ticks,
  events: z.array(eventSchema).max(20),
  citizens: z.array(z.enum(citizens)).max(9),
  agentStatuses: z.array(agentStatusSchema).max(9),
});
export type RuntimeState = z.infer<typeof runtimeStateSchema>;
export type AgentStatus = z.infer<typeof agentStatusSchema>;
export type World = z.infer<typeof worldSchema>;
export const csrfSchema = z.strictObject({
  token: z.string().regex(/^[a-f0-9]{64}$/),
});

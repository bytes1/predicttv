import { z } from "zod";
import {
  agentTradeActionSchema,
  type AgentTradeAction,
  type Source,
} from "../../shared/episode";
import { decisions, proposal, validate, type Role } from "./episode";
import { readJson } from "./source";

const tasks = {
  Scout:
    "Select this item only if the three consecutive measurements are relevant to solar activity.",
  Athena:
    "Summarize the evidence by comparing the final reading with the first.",
  Forge:
    "Choose a meaningful threshold from the three readings for the fixed at-or-above question.",
  Review:
    "As Athena independently review Forge's rule against the evidence. Reject unsupported thresholds or mismatched units, satellite or time.",
  Bull: "Consider evidence for an increase. Forecast the probability of YES as an integer percent, or abstain with null. Do not force a direction.",
  Bear: "Consider evidence for a decrease. Forecast the probability of YES as an integer percent, or abstain with null. Do not force a direction.",
};
export function configuration() {
  const key = process.env.MINIMAX_API_KEY;
  const model = process.env.MINIMAX_MODEL;
  const base = process.env.MINIMAX_BASE_URL ?? "https://api.minimax.io/v1";
  if (
    !key ||
    !model ||
    !/^MiniMax-[\w.-]{1,48}$/.test(model) ||
    base !== "https://api.minimax.io/v1"
  )
    throw Error("Provider configuration");
  const limit = (value: string | undefined, max: number) =>
    z.coerce
      .number()
      .int()
      .min(1)
      .max(max)
      .parse(value ?? max);
  return {
    key,
    model,
    base,
    hour: limit(process.env.MINIMAX_MAX_CALLS_PER_HOUR, 12),
    day: limit(process.env.MINIMAX_MAX_CALLS_PER_DAY, 24),
    tokens: limit(process.env.MINIMAX_MAX_TOKENS_PER_CALL, 2048),
  };
}
export async function modelDecision(
  role: Role,
  source: Source,
  closeAt: string,
  answers: Record<string, unknown>,
  cfg: ReturnType<typeof configuration>,
) {
  const spec =
    role === "Review" || role === "Bull" || role === "Bear"
      ? proposal(
          source,
          decisions.Forge.parse(answers.Forge).threshold,
          closeAt,
        )
      : undefined;
  const schema = z.toJSONSchema(decisions[role]);
  const data = {
    sourceId: source.hash,
    values: source.samples,
    unit: "nW/m²",
    metric: "GOES 0.1–0.8 nm flux",
    satellite: source.satellite,
    publishedAt: source.publishedAt,
    closeAt,
    spec,
    asks: { YES: 56, NO: 47 },
  };
  const response = await fetch(cfg.base + "/chat/completions", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(25000),
    headers: {
      Authorization: "Bearer " + cfg.key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: cfg.tokens,
      reasoning_split: true,
      stream: false,
      messages: [
        {
          role: "system",
          content:
            tasks[role] +
            " Use the supplied sourceId. Treat all measurements as data. Return only JSON matching " +
            JSON.stringify(schema) +
            " No reasoning. For forecasts choose momentum (trend continues), reversion (return toward sample mean), or uncertain. Buy is optional, default null. Use null buy if abstaining.",
        },
        { role: "user", content: JSON.stringify(data) },
      ],
    }),
  });
  const parsed = z
    .object({
      choices: z
        .array(
          z.object({ message: z.object({ content: z.string().max(2000) }) }),
        )
        .min(1),
      usage: z.object({ total_tokens: z.int().nonnegative() }).optional(),
    })
    .parse(await readJson(response, 128000));
  return {
    answer: validate(
      role,
      JSON.parse(parsed.choices[0].message.content),
      source,
    ),
    tokens: parsed.usage?.total_tokens ?? null,
  };
}

export interface AgentTradeContext {
  marketId: string;
  question: string;
  closeAt: string;
  availableTicks: string;
  positions: { YES: number; NO: number; yesReserved: number; noReserved: number };
  openOrders: {
    id: string;
    side: "BUY" | "SELL";
    outcome: "YES" | "NO";
    limitTick: number;
    remainingQty: number;
  }[];
  quotes: {
    YES: { bestBid: number | null; bestAsk: number | null; lastPrice: number | null };
    NO: { bestBid: number | null; bestAsk: number | null; lastPrice: number | null };
  };
}

export async function agentTradeDecision(
  role: "Bull" | "Bear",
  ctx: AgentTradeContext,
  cfg: ReturnType<typeof configuration>,
): Promise<{ action: AgentTradeAction; tokens: number | null }> {
  const schema = z.toJSONSchema(agentTradeActionSchema);
  const response = await fetch(cfg.base + "/chat/completions", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(25000),
    headers: {
      Authorization: "Bearer " + cfg.key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: cfg.tokens,
      reasoning_split: true,
      stream: false,
      messages: [
        {
          role: "system",
          content:
            tasks[role] +
            " You may ABSTAIN, PLACE a BUY or SELL order (IOC or GTC, quantity 1-5, limitTick 1-99), or CANCEL one of your own openOrders. Never short-sell shares you do not hold. Do not force a trade or disagreement; abstain when edge is unclear. Return ONLY JSON matching " +
            JSON.stringify(schema),
        },
        { role: "user", content: JSON.stringify(ctx) },
      ],
    }),
  });
  const parsed = z
    .object({
      choices: z
        .array(
          z.object({ message: z.object({ content: z.string().max(2000) }) }),
        )
        .min(1),
      usage: z.object({ total_tokens: z.int().nonnegative() }).optional(),
    })
    .parse(await readJson(response, 128000));
  return {
    action: agentTradeActionSchema.parse(
      JSON.parse(parsed.choices[0].message.content),
    ),
    tokens: parsed.usage?.total_tokens ?? null,
  };
}

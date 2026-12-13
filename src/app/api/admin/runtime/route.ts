import { timingSafeEqual } from "node:crypto";
import { connection } from "next/server";
import { z } from "zod";
import { runtime } from "@/server/runtime";
import { failure, privateHeaders } from "@/server/auth";
import { DemoExchange, Rejected } from "@/server/exchange";
import { cancelMarket } from "@/server/db/settlement";
import { evaluateFixtureObservation } from "@/server/settlement/verify";
import { cancelPolicySchema } from "@/shared/market";

const cancelBodySchema = z.strictObject({
  marketId: z.uuid(),
  policyReason: cancelPolicySchema,
});

const fixtureSettleBodySchema = z.strictObject({
  observedFlux: z
    .union([z.number().positive().max(0.01), z.string().max(32)])
    .optional(),
  archiveFlux: z
    .union([z.number().positive().max(0.01), z.string().max(32)])
    .optional(),
  satellite: z.int().positive().optional(),
  missing: z.boolean().optional(),
  stale: z.boolean().optional(),
  contradictory: z.boolean().optional(),
});

async function readBoundedJson(req: Request) {
  if (!req.body) return {};
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 2048) {
      void reader.cancel().catch(() => {});
      return undefined;
    }
    text += decoder.decode(value, { stream: true });
  }
  const full = (text + decoder.decode()).trim();
  if (!full) return {};
  try {
    return JSON.parse(full) as unknown;
  } catch {
    return undefined;
  }
}

async function control(req: Request, write: boolean) {
  await connection();
  const secret = process.env.ADMIN_SECRET;
  const actual = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + secret);
  if (
    !secret ||
    secret.length < 32 ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  )
    return failure(403, "FORBIDDEN");
  try {
    const { pool, store, exchange } = runtime();
    if (!write) {
      if (!pool) {
        const m = await exchange.market();
        return Response.json(
          { mode: store.mode, marketState: m?.state ?? null },
          { headers: privateHeaders },
        );
      }
      const episode = (
        await pool.query(
          "SELECT status,paused,episodes_completed,last_heartbeat_at,next_run_after,last_error,updated_at FROM episode_job WHERE singleton",
        )
      ).rows[0];
      const settlement = (
        await pool.query(
          `SELECT market_id,phase,run_after,attempts,last_error,updated_at
           FROM settlement_jobs ORDER BY updated_at DESC LIMIT 1`,
        )
      ).rows[0];
      const broadcast = (
        await pool.query(
          `SELECT status,watch_url,last_event_id::text AS last_event_id,updated_at,
            (SELECT count(*)::int FROM broadcast_deliveries WHERE status='sent') AS sent_count,
            (SELECT count(*)::int FROM broadcast_deliveries WHERE status IN ('pending','failed')) AS pending_count,
            (SELECT count(*)::int FROM broadcast_deliveries WHERE status='uncertain') AS uncertain_count
           FROM broadcast_sessions WHERE singleton`,
        )
      ).rows[0];
      return Response.json(
        {
          ...episode,
          settlement: settlement ?? null,
          broadcast: broadcast ?? null,
        },
        { headers: privateHeaders },
      );
    }

    const action = req.headers.get("x-runtime-action");
    if (action === "pause" || action === "resume") {
      if (!pool) return failure(409, "FIXTURE");
      const paused = action === "pause";
      const result = await pool.query(
        "UPDATE episode_job SET paused=$1,updated_at=now(),lease_token=NULL,lease_until=NULL WHERE singleton AND paused<>$1",
        [paused],
      );
      if (paused) {
        await pool.query(
          "UPDATE settlement_jobs SET lease_token=NULL,lease_until=NULL,updated_at=now() WHERE lease_token IS NOT NULL",
        );
        await pool.query(
          "UPDATE broadcast_sessions SET lease_token=NULL,lease_until=NULL,updated_at=now() WHERE lease_token IS NOT NULL",
        );
        await pool.query(
          "UPDATE broadcast_deliveries SET lease_token=NULL,lease_until=NULL,updated_at=now() WHERE lease_token IS NOT NULL",
        );
      }
      return Response.json(
        { changed: !!result.rowCount },
        { headers: privateHeaders },
      );
    }

    if (action === "cancel") {
      const raw = await readBoundedJson(req);
      const parsed = cancelBodySchema.safeParse(raw);
      if (!parsed.success) return failure(400, "INVALID_CANCEL");
      if (pool) {
        const resolution = await cancelMarket(
          pool,
          parsed.data.marketId,
          parsed.data.policyReason,
        );
        return Response.json(
          { cancelled: true, resolution },
          { headers: privateHeaders },
        );
      }
      if (exchange instanceof DemoExchange) {
        if (parsed.data.marketId !== exchange.funded.spec.id) {
          return failure(404, "UNKNOWN_MARKET");
        }
        const resolution = exchange.cancel(parsed.data.policyReason);
        return Response.json(
          { cancelled: true, resolution },
          { headers: privateHeaders },
        );
      }
      return failure(503, "UNAVAILABLE");
    }

    if (action === "fixture-settle") {
      if (store.mode !== "fixture" || !(exchange instanceof DemoExchange)) {
        return failure(409, "LIVE_ONLY_VERIFIED");
      }
      const raw = await readBoundedJson(req);
      const parsed = fixtureSettleBodySchema.safeParse(raw);
      if (!parsed.success) return failure(400, "INVALID_FIXTURE_SETTLE");
      exchange.close(Date.now(), true);
      const resolution = evaluateFixtureObservation(
        exchange.funded.spec,
        parsed.data,
      );
      const committed = exchange.settle(resolution);
      return Response.json(
        { resolution: committed },
        { headers: privateHeaders },
      );
    }

    return failure(400, "INVALID_ACTION");
  } catch (error) {
    return error instanceof Rejected
      ? failure(409, error.message)
      : failure(503, "UNAVAILABLE");
  }
}
export function GET(req: Request) {
  return control(req, false);
}
export function POST(req: Request) {
  return control(req, true);
}

import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { eventSchema } from "../../shared/contracts";
import {
  AmbiguousDeliveryError,
  BROADCASTABLE_EVENTS,
  HttpNewTvMcpClient,
  RetryableBroadcastError,
  TermsRequiredError,
  assertSafePublicText,
  broadcastConfig,
  decryptKey,
  encryptKey,
  formatBroadcastStep,
  safeNewTvWatchUrl,
  type NewTvConfig,
  type NewTvMcpTransport,
} from "../broadcast/newtv";

const claimDeliverySQL = `UPDATE broadcast_deliveries
 SET status='sending',
     lease_token=$1,
     lease_until=clock_timestamp()+interval '30 seconds',
     attempts=attempts+1,
     updated_at=now()
 WHERE event_id=(
   SELECT d.event_id FROM broadcast_deliveries d
   WHERE (d.status='pending' OR (d.status='failed' AND d.attempts<3))
     AND (d.lease_until IS NULL OR d.lease_until<clock_timestamp())
     AND NOT EXISTS(SELECT 1 FROM episode_job WHERE singleton AND paused)
   ORDER BY d.event_id ASC
   FOR UPDATE SKIP LOCKED
   LIMIT 1
 )
 RETURNING event_id::text AS event_id, event_type, attempts`;

export async function syncBroadcastOutbox(pool: Pool): Promise<number> {
  const broadcastable = Array.from(BROADCASTABLE_EVENTS);
  const result = await pool.query(
    `INSERT INTO broadcast_deliveries(event_id, event_type, dedupe_key, status)
     SELECT e.id,
            e.public_payload->>'type',
            'newtv:event:' || e.id::text,
            CASE WHEN (e.public_payload->>'type') = ANY($1::text[]) THEN 'pending' ELSE 'skipped' END
     FROM events e
     WHERE NOT EXISTS(SELECT 1 FROM broadcast_deliveries d WHERE d.event_id=e.id)
     ORDER BY e.id ASC
     ON CONFLICT(event_id) DO NOTHING`,
    [broadcastable],
  );
  return result.rowCount ?? 0;
}

async function ensureLiveSession(
  pool: Pool,
  cfg: NewTvConfig,
  transport: NewTvMcpTransport,
): Promise<{ id: string; key: string } | null> {
  const current = (
    await pool.query(
      "SELECT status, broadcast_id, broadcast_key_enc FROM broadcast_sessions WHERE singleton",
    )
  ).rows[0];
  if (!current) return null;
  if (
    current.status === "live" &&
    current.broadcast_id &&
    current.broadcast_key_enc
  ) {
    return {
      id: current.broadcast_id as string,
      key: decryptKey(
        current.broadcast_key_enc as string,
        cfg.encryptionSecret,
      ),
    };
  }
  if (current.status === "blocked_terms" || current.status === "ended") {
    return null;
  }

  const token = randomUUID();
  const claimed = (
    await pool.query(
      `UPDATE broadcast_sessions
       SET lease_token=$1, lease_until=clock_timestamp()+interval '30 seconds', updated_at=now()
       WHERE singleton
         AND status IN ('idle','error')
         AND (lease_until IS NULL OR lease_until<clock_timestamp())
         AND NOT EXISTS(SELECT 1 FROM episode_job WHERE singleton AND paused)
       RETURNING singleton`,
      [token],
    )
  ).rows[0];
  if (!claimed) return null;

  try {
    const goal = assertSafePublicText(
      `PredictTV shared paper forecasting village — participate with free fictional credits at ${cfg.participationUrl}`,
    );
    const args: Record<string, unknown> = {
      goal,
      project: "PredictTV",
      kind: "web",
      site: cfg.participationUrl,
      agent_name: "PredictTV",
      public: true,
      tags: ["predicttv", "forecasting", "paper-market", "nextjs"],
    };
    if (cfg.agentToken) args.agent_token = cfg.agentToken;
    if (cfg.acceptance) args.acceptance = cfg.acceptance;
    if (cfg.eventCode) args.event = cfg.eventCode;
    if (cfg.team) args.team = cfg.team;

    // External MCP network call happens strictly outside any DB transaction/lock.
    const started = await transport.goLive(args);
    const safeWatch = safeNewTvWatchUrl(started.watchUrl);
    const encrypted = encryptKey(started.key, cfg.encryptionSecret);
    const updated = await pool.query(
      `UPDATE broadcast_sessions
       SET status='live',
           broadcast_id=$2,
           broadcast_key_enc=$3,
           watch_url=$4,
           lease_token=NULL,
           lease_until=NULL,
           updated_at=now()
       WHERE singleton AND lease_token=$1`,
      [token, started.id, encrypted, safeWatch],
    );
    if (!updated.rowCount) return null;
    return { id: started.id, key: started.key };
  } catch (err) {
    const nextStatus =
      err instanceof TermsRequiredError ? "blocked_terms" : "error";
    await pool
      .query(
        `UPDATE broadcast_sessions
         SET status=$2, lease_token=NULL, lease_until=NULL, updated_at=now()
         WHERE singleton AND lease_token=$1`,
        [token, nextStatus],
      )
      .catch(() => {});
    return null;
  }
}

export async function runBroadcast(
  pool: Pool,
  options: {
    config?: NewTvConfig | null;
    transport?: NewTvMcpTransport;
    maxBatch?: number;
  } = {},
): Promise<{ sent: number; uncertain: number; blocked: boolean }> {
  const cfg =
    options.config !== undefined ? options.config : broadcastConfig(process.env);
  if (!cfg) return { sent: 0, uncertain: 0, blocked: false };

  const paused = (
    await pool.query("SELECT paused FROM episode_job WHERE singleton")
  ).rows[0]?.paused;
  if (paused) return { sent: 0, uncertain: 0, blocked: false };

  // Any row whose sending lease expired after a crash has ambiguous remote delivery state:
  // mark it 'uncertain' instead of blindly resending and risking a duplicate remote step.
  const crashed = await pool.query(
    `UPDATE broadcast_deliveries
     SET status='uncertain',uncertain_at=clock_timestamp(),lease_token=NULL,lease_until=NULL,
         last_error='CRASHED_MID_SEND',updated_at=now()
     WHERE status='sending' AND lease_until<clock_timestamp()`,
  );
  let uncertain = crashed.rowCount ?? 0;

  await syncBroadcastOutbox(pool);

  const pendingCheck = (
    await pool.query(
      `SELECT count(*)::int AS n FROM broadcast_deliveries
       WHERE status='pending' OR (status='failed' AND attempts<3)`,
    )
  ).rows[0]?.n;
  if (!pendingCheck) return { sent: 0, uncertain, blocked: false };

  const transport = options.transport ?? new HttpNewTvMcpClient(cfg);
  const session = await ensureLiveSession(pool, cfg, transport);
  if (!session) {
    const status = (
      await pool.query("SELECT status FROM broadcast_sessions WHERE singleton")
    ).rows[0]?.status;
    return { sent: 0, uncertain, blocked: status === "blocked_terms" };
  }

  let sent = 0;
  let sawResolved = false;
  const maxBatch = options.maxBatch ?? 10;

  for (let i = 0; i < maxBatch; i++) {
    const token = randomUUID();
    const claimed = (await pool.query(claimDeliverySQL, [token])).rows[0];
    if (!claimed) break;

    const eventId = claimed.event_id as string;
    const row = (
      await pool.query(
        "SELECT id::text AS seq, public_payload FROM events WHERE id=$1",
        [eventId],
      )
    ).rows[0];
    if (!row) {
      await pool.query(
        `UPDATE broadcast_deliveries
         SET status='skipped', lease_token=NULL, lease_until=NULL, last_error='MISSING_EVENT', updated_at=now()
         WHERE event_id=$1 AND lease_token=$2`,
        [eventId, token],
      );
      continue;
    }

    let step;
    try {
      const parsed = eventSchema.parse({ ...row.public_payload, id: row.seq });
      step = formatBroadcastStep(parsed, cfg.participationUrl);
    } catch {
      await pool.query(
        `UPDATE broadcast_deliveries
         SET status='failed', lease_token=NULL, lease_until=NULL, last_error='UNSAFE_EVENT', attempts=3, updated_at=now()
         WHERE event_id=$1 AND lease_token=$2`,
        [eventId, token],
      );
      continue;
    }

    if (!step) {
      await pool.query(
        `UPDATE broadcast_deliveries
         SET status='skipped', lease_token=NULL, lease_until=NULL, updated_at=now()
         WHERE event_id=$1 AND lease_token=$2`,
        [eventId, token],
      );
      continue;
    }

    try {
      // External MCP call runs strictly outside database transactions/locks.
      const res = await transport.broadcastStep({
        id: session.id,
        key: session.key,
        ...step,
      });
      await pool.query(
        `UPDATE broadcast_deliveries
         SET status='sent', sent_at=clock_timestamp(), lease_token=NULL, lease_until=NULL,
             last_error=$3, updated_at=now()
         WHERE event_id=$1 AND lease_token=$2`,
        [eventId, token, res.secretsRemoved ? "SECRETS_SCRUBBED" : null],
      );
      await pool.query(
        `UPDATE broadcast_sessions
         SET last_event_id=GREATEST(last_event_id, $1::bigint), updated_at=now()
         WHERE singleton`,
        [eventId],
      );
      sent += 1;
      if (claimed.event_type === "MARKET_RESOLVED") sawResolved = true;
    } catch (err) {
      const code =
        err instanceof Error
          ? err.message.replace(/[^A-Z0-9_]/gi, "_").slice(0, 48)
          : "MCP_ERROR";
      if (err instanceof RetryableBroadcastError) {
        await pool
          .query(
            `UPDATE broadcast_deliveries
             SET status='failed', lease_token=NULL, lease_until=NULL, last_error=$3, updated_at=now()
             WHERE event_id=$1 AND lease_token=$2`,
            [eventId, token, code],
          )
          .catch(() => {});
      } else {
        // Ambiguous or post-dispatch error: never blindly resend a potentially delivered remote step.
        uncertain += 1;
        const label =
          err instanceof AmbiguousDeliveryError ? code : "AMBIGUOUS_" + code;
        await pool
          .query(
            `UPDATE broadcast_deliveries
             SET status='uncertain', uncertain_at=clock_timestamp(), lease_token=NULL, lease_until=NULL,
                 last_error=$3, updated_at=now()
             WHERE event_id=$1 AND lease_token=$2`,
            [eventId, token, label.slice(0, 48)],
          )
          .catch(() => {});
      }
      break;
    }
  }

  if (sawResolved) {
    const remaining = (
      await pool.query(
        `SELECT
          EXISTS(SELECT 1 FROM broadcast_deliveries WHERE status='pending' OR (status='failed' AND attempts<3)) AS has_pending,
          EXISTS(SELECT 1 FROM settlement_jobs WHERE phase IN ('close','verify')) AS has_settlement`,
      )
    ).rows[0];
    if (remaining && !remaining.has_pending && !remaining.has_settlement) {
      try {
        await transport.endBroadcast({
          id: session.id,
          key: session.key,
          status: "done",
          answer: assertSafePublicText(
            `PredictTV forecasting episode completed and settled. Explore the village at ${cfg.participationUrl}`,
          ),
        });
        await pool.query(
          `UPDATE broadcast_sessions
           SET status='ended', lease_token=NULL, lease_until=NULL, updated_at=now()
           WHERE singleton AND status='live'`,
        );
      } catch {
        /* keep live status so a later tick or operator can inspect */
      }
    }
  }

  return { sent, uncertain, blocked: false };
}

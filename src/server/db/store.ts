import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  accountSchema,
  agentPublicStatusSchema,
  citizens,
  ticks,
  type AgentStatus,
  type RuntimeState,
} from "../../shared/contracts";
import { joined, publicEvent, type Store } from "../store";
import { safeNewTvWatchUrl } from "../broadcast/newtv";
import { transaction } from "./connection";
import { issue, seeds } from "./setup";

async function lookup(c: PoolClient | Pool, hash: string) {
  const { rows } = await c.query(
    `SELECT participant_id AS "participantId", available_ticks::text AS "availableTicks",
    reserved_ticks::text AS "reservedTicks" FROM sessions JOIN accounts USING(participant_id)
    WHERE id_hash=$1 AND expires_at>clock_timestamp()`,
    [hash],
  );
  return rows.length ? accountSchema.parse(rows[0]) : undefined;
}

export class NeonStore implements Store {
  readonly mode = "live";
  constructor(private readonly pool: Pool) {}
  async ready() {
    const { rows } = await this.pool.query(
      `SELECT p.id, p.display_name, a.role, a.enabled
      FROM participants p JOIN accounts ac ON ac.participant_id=p.id
      JOIN credit_journal j ON j.account_id=p.id AND j.reason='ISSUANCE'
      LEFT JOIN agents a ON a.participant_id=p.id
      WHERE p.id=ANY($1::uuid[]) AND EXISTS(SELECT 1 FROM schema_migrations WHERE version='001_foundation')
      AND EXISTS(SELECT 1 FROM event_cursor_lock WHERE singleton)
      AND to_regclass('sessions') IS NOT NULL AND to_regclass('events') IS NOT NULL
      AND to_regclass('runtime_leases') IS NOT NULL
      AND EXISTS(SELECT 1 FROM schema_migrations WHERE version='002_market')
      AND EXISTS(SELECT 1 FROM schema_migrations WHERE version='003_episode')
      AND EXISTS(SELECT 1 FROM schema_migrations WHERE version='004_settlement')
      AND EXISTS(SELECT 1 FROM schema_migrations WHERE version='005_broadcast')
      AND EXISTS(SELECT 1 FROM schema_migrations WHERE version='006_autonomous')
      AND EXISTS(SELECT 1 FROM schema_migrations WHERE version='007_orderbook')`,
      [seeds.map((s) => s.id)],
    );
    return (
      rows.length === seeds.length &&
      seeds.every(({ id, name }) =>
        rows.some(
          (r) =>
            r.id === id &&
            r.display_name === name &&
            (name === "Treasury" || r.role === name) &&
            (name !== "Sentinel" || !r.enabled),
        ),
      )
    );
  }
  me(hash: string) {
    return lookup(this.pool, hash);
  }
  join(hash: string, signup: string, expires: number) {
    return transaction(this.pool, async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        signup,
      ]);
      const prior = await c.query(
        "SELECT id_hash FROM sessions WHERE signup_hash=$1",
        [signup],
      );
      if (prior.rows.length)
        return prior.rows[0].id_hash === hash ? lookup(c, hash) : undefined;
      const id = randomUUID();
      await issue(c, id, "HUMAN", null);
      await c.query(
        "INSERT INTO sessions(id_hash,signup_hash,participant_id,expires_at) VALUES($1,$2,$3,$4)",
        [hash, signup, id, new Date(expires)],
      );
      const account = await lookup(c, hash);
      if (!account) throw Error("Expired signup");
      // Last domain lock. The counter rolls back with the event and is held to commit.
      const { rows } = await c.query(
        "UPDATE event_cursor_lock SET cursor_id=cursor_id+1 WHERE singleton RETURNING cursor_id::text",
      );
      const event = joined(rows[0].cursor_id);
      await c.query("INSERT INTO events(id,public_payload) VALUES($1,$2)", [
        event.id,
        event,
      ]);
      return account;
    });
  }
  async telemetry(): Promise<{
    runtimeState: RuntimeState;
    agentStatuses: AgentStatus[];
    broadcastWatchUrl: string | null;
  }> {
    const job = (
      await this.pool.query(
        `SELECT paused,
          (last_heartbeat_at IS NOT NULL AND last_heartbeat_at > clock_timestamp() - interval '45 seconds') AS alive
         FROM episode_job WHERE singleton`,
      )
    ).rows[0];
    const runtimeState: RuntimeState = job?.paused
      ? "paused"
      : job?.alive
        ? "live"
        : "offline";
    const { rows } = await this.pool.query(
      "SELECT role, enabled, public_status, last_action_at FROM agents",
    );
    const byRole = new Map<
      string,
      { enabled: boolean; public_status: string; last_action_at: Date | null }
    >();
    for (const r of rows) byRole.set(r.role, r);
    const agentStatuses: AgentStatus[] = citizens.map((name) => {
      if (name === "Sentinel") {
        return { name, enabled: false, status: "inactive", lastActionAt: null };
      }
      const r = byRole.get(name);
      const parsedStatus = agentPublicStatusSchema.safeParse(
        r?.public_status ?? "idle",
      );
      return {
        name,
        enabled: Boolean(r?.enabled),
        status: parsedStatus.success ? parsedStatus.data : "idle",
        lastActionAt:
          r?.last_action_at instanceof Date
            ? r.last_action_at.toISOString()
            : null,
      };
    });
    const bcast = (
      await this.pool.query(
        "SELECT status, watch_url FROM broadcast_sessions WHERE singleton",
      )
    ).rows[0];
    const liveWatch =
      bcast?.status === "live"
        ? safeNewTvWatchUrl(bcast.watch_url as string | null)
        : null;
    const broadcastWatchUrl =
      liveWatch ?? safeNewTvWatchUrl(process.env.NEWTV_WATCH_URL);
    return { runtimeState, agentStatuses, broadcastWatchUrl };
  }
  recent(limit: number) {
    return transaction(
      this.pool,
      async (c) => {
        const cursor = ticks.parse(
          (
            await c.query(
              "SELECT cursor_id::text FROM event_cursor_lock WHERE singleton",
            )
          ).rows[0].cursor_id,
        );
        const { rows } = await c.query(
          "SELECT id::text AS seq,public_payload FROM events ORDER BY id DESC LIMIT $1",
          [limit],
        );
        return {
          cursor,
          events: rows
            .reverse()
            .map((r) => publicEvent({ ...r.public_payload, id: r.seq })),
        };
      },
      true,
    );
  }
}

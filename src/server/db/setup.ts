import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Pool, PoolClient } from "pg";
import { citizens } from "../../shared/contracts";
import { transaction } from "./connection";

export async function migrate(pool: Pool) {
  for (const version of [
    "001_foundation",
    "002_market",
    "003_episode",
    "004_settlement",
    "005_broadcast",
    "006_autonomous",
    "007_orderbook",
  ])
    await applyMigration(pool, version);
}

async function applyMigration(pool:Pool,version:string) {
  const sql = (
    await readFile("src/server/db/migrations/" + version + ".sql", "utf8")
  ).replaceAll("\r\n", "\n");
  const hash = createHash("sha256").update(sql).digest("hex");
  await transaction(pool, async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(730221)");
    await c.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz DEFAULT now())",
    );
    const { rows } = await c.query(
      "SELECT checksum FROM schema_migrations WHERE version=$1",
      [version],
    );
    if (rows.length) {
      if (rows[0].checksum !== hash) throw Error("Migration drift");
      return;
    }
    await c.query(sql);
    await c.query(
      "INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)",
      [version, hash],
    );
  });
}

export async function issue(
  c: PoolClient,
  id: string,
  kind: string,
  name: string | null,
) {
  const created = await c.query(
    "INSERT INTO participants(id,kind,display_name) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING",
    [id, kind, name],
  );
  if (!created.rowCount) return;
  await c.query(
    "INSERT INTO accounts(participant_id,available_ticks) VALUES($1,100000)",
    [id],
  );
  await c.query(
    "INSERT INTO credit_journal(operation_id,account_id,available_delta,reason) VALUES($1,$1,100000,'ISSUANCE')",
    [id],
  );
  if (kind === "AGENT")
    await c.query("INSERT INTO agents(participant_id,role) VALUES($1,$2)", [
      id,
      name,
    ]);
}

export const seeds = ["Treasury", ...citizens].map((name, i) => ({
  name,
  id: "a9a0ef28-3277-44d6-8a11-" + String(i + 1).padStart(12, "0"),
}));
export async function seed(pool: Pool) {
  await transaction(pool, async (c) => {
    for (const { id, name } of seeds)
      await issue(c, id, name === "Treasury" ? "SYSTEM" : "AGENT", name);
  });
}

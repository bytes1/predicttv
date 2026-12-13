ALTER TABLE episode_job
  ADD COLUMN next_run_after timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN last_heartbeat_at timestamptz,
  ADD COLUMN last_error text,
  ADD COLUMN episodes_completed integer NOT NULL DEFAULT 0 CHECK(episodes_completed>=0);

ALTER TABLE agents
  ADD COLUMN last_action_at timestamptz;

CREATE TABLE episode_history (
  market_id uuid PRIMARY KEY,
  source_hash text UNIQUE NOT NULL,
  rule_hash text UNIQUE,
  status text NOT NULL CHECK(status IN ('complete','rejected','failed')),
  completed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE broadcast_deliveries
  DROP CONSTRAINT IF EXISTS broadcast_deliveries_status_check;

ALTER TABLE broadcast_deliveries
  ADD COLUMN uncertain_at timestamptz,
  ADD CONSTRAINT broadcast_deliveries_status_check
    CHECK(status IN ('pending','sending','sent','skipped','failed','uncertain'));

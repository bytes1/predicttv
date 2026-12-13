ALTER TABLE markets
  ADD COLUMN outcome text CHECK(outcome IN ('YES','NO','CANCELLED','DISPUTED')),
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN settled_at timestamptz;

ALTER TABLE markets
  ADD CONSTRAINT markets_state_check CHECK(state IN ('OPEN','CLOSED','DISPUTED','RESOLVED','CANCELLED'));

CREATE TABLE resolutions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  market_id uuid NOT NULL REFERENCES markets,
  outcome text NOT NULL CHECK(outcome IN ('YES','NO','CANCELLED','DISPUTED')),
  evidence_json jsonb NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  rule_hash text NOT NULL,
  verifier_type text NOT NULL CHECK(verifier_type IN ('NOAA_SWPC_VERIFIED','POLICY_CANCELLATION','FIXTURE_TEST'))
);
CREATE UNIQUE INDEX one_final_resolution ON resolutions(market_id) WHERE outcome IN ('YES','NO','CANCELLED');
CREATE UNIQUE INDEX one_dispute_resolution ON resolutions(market_id) WHERE outcome='DISPUTED';
CREATE TRIGGER immutable_resolutions BEFORE UPDATE OR DELETE ON resolutions FOR EACH ROW EXECUTE FUNCTION predict_immutable();

CREATE TABLE redemptions (
  market_id uuid NOT NULL REFERENCES markets,
  participant_id uuid NOT NULL REFERENCES accounts,
  operation_id uuid UNIQUE NOT NULL,
  outcome text NOT NULL CHECK(outcome IN ('YES','NO','CANCELLED')),
  yes_burned integer NOT NULL CHECK(yes_burned>=0),
  no_burned integer NOT NULL CHECK(no_burned>=0),
  cost_ticks bigint NOT NULL CHECK(cost_ticks>=0),
  payout_ticks bigint NOT NULL CHECK(payout_ticks>=0),
  settled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(market_id,participant_id)
);
CREATE TRIGGER immutable_redemptions BEFORE UPDATE OR DELETE ON redemptions FOR EACH ROW EXECUTE FUNCTION predict_immutable();

CREATE TABLE settlement_jobs (
  market_id uuid PRIMARY KEY REFERENCES markets,
  dedupe_key text UNIQUE NOT NULL,
  phase text NOT NULL DEFAULT 'close' CHECK(phase IN ('close','verify','settled','disputed','cancelled','failed')),
  run_after timestamptz NOT NULL,
  lease_token uuid,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX settlement_jobs_due ON settlement_jobs(phase,run_after) WHERE phase IN ('close','verify');

INSERT INTO settlement_jobs(market_id,dedupe_key,phase,run_after)
SELECT id,'settle:'||id::text,CASE WHEN state='OPEN' THEN 'close' ELSE 'verify' END,close_at
FROM markets
WHERE state IN ('OPEN','CLOSED')
ON CONFLICT(market_id) DO NOTHING;

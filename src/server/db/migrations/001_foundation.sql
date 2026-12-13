CREATE TABLE participants (
  id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('HUMAN','AGENT','SYSTEM')),
  display_name text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE accounts (
  participant_id uuid PRIMARY KEY REFERENCES participants,
  available_ticks bigint NOT NULL CHECK(available_ticks >= 0),
  reserved_ticks bigint NOT NULL DEFAULT 0 CHECK(reserved_ticks >= 0)
);
CREATE TABLE credit_journal (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operation_id uuid UNIQUE NOT NULL, account_id uuid NOT NULL REFERENCES accounts,
  available_delta bigint NOT NULL, reserved_delta bigint NOT NULL DEFAULT 0,
  reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_grant ON credit_journal(account_id) WHERE reason='ISSUANCE';
CREATE TABLE agents (
  participant_id uuid PRIMARY KEY REFERENCES participants, role text UNIQUE NOT NULL,
  enabled boolean NOT NULL DEFAULT false, public_status text NOT NULL DEFAULT 'inactive'
);
CREATE TABLE sessions (
  id_hash text PRIMARY KEY, signup_hash text UNIQUE NOT NULL,
  participant_id uuid UNIQUE NOT NULL REFERENCES participants, expires_at timestamptz NOT NULL
);
CREATE INDEX session_expiry ON sessions(expires_at);
CREATE TABLE event_cursor_lock (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), cursor_id bigint NOT NULL DEFAULT 0
);
INSERT INTO event_cursor_lock DEFAULT VALUES;
CREATE TABLE events (
  id bigint PRIMARY KEY CHECK(id>0), public_payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE runtime_leases (name text PRIMARY KEY, token uuid NOT NULL, expires_at timestamptz NOT NULL);
CREATE FUNCTION predict_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'append only'; END; $$;
CREATE TRIGGER immutable_events BEFORE UPDATE OR DELETE ON events FOR EACH ROW EXECUTE FUNCTION predict_immutable();
CREATE TRIGGER immutable_journal BEFORE UPDATE OR DELETE ON credit_journal FOR EACH ROW EXECUTE FUNCTION predict_immutable();

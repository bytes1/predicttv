CREATE TABLE broadcast_sessions (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  broadcast_id text UNIQUE,
  broadcast_key_enc text,
  watch_url text,
  status text NOT NULL DEFAULT 'idle' CHECK(status IN ('idle','live','ended','blocked_terms','error')),
  lease_token uuid,
  lease_until timestamptz,
  last_event_id bigint NOT NULL DEFAULT 0 CHECK(last_event_id>=0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO broadcast_sessions DEFAULT VALUES;

CREATE TABLE broadcast_deliveries (
  event_id bigint PRIMARY KEY REFERENCES events(id),
  event_type text NOT NULL,
  dedupe_key text UNIQUE NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','skipped','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
  lease_token uuid,
  lease_until timestamptz,
  sent_at timestamptz,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX broadcast_deliveries_due ON broadcast_deliveries(status,event_id) WHERE status IN ('pending','failed');

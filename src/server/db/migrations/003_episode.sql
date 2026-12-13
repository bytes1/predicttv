CREATE TABLE episode_job (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 market_id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
 paused boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','failed','complete','rejected')),
 lease_token uuid, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0,
 source_hash text UNIQUE, source jsonb, close_at timestamptz,
 decisions jsonb NOT NULL DEFAULT '{}', calls jsonb NOT NULL DEFAULT '{}',
 rule_hash text UNIQUE, updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO episode_job DEFAULT VALUES;
CREATE TABLE model_usage (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 role text NOT NULL, model text NOT NULL, started_at timestamptz NOT NULL DEFAULT now(),
 tokens integer, succeeded boolean NOT NULL DEFAULT false
);
CREATE INDEX usage_start ON model_usage(started_at);
CREATE FUNCTION protect_spec() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.spec IS DISTINCT FROM OLD.spec OR NEW.close_at IS DISTINCT FROM OLD.close_at
 OR NEW.maker IS DISTINCT FROM OLD.maker THEN RAISE EXCEPTION 'immutable market'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER immutable_spec BEFORE UPDATE ON markets FOR EACH ROW EXECUTE FUNCTION protect_spec();

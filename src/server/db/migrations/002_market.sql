CREATE TABLE markets (
 id uuid PRIMARY KEY, maker uuid NOT NULL REFERENCES accounts,
 spec jsonb NOT NULL, close_at timestamptz NOT NULL, state text NOT NULL DEFAULT 'OPEN'
);
CREATE UNIQUE INDEX single_open ON markets(state) WHERE state='OPEN';
CREATE TABLE market_vaults (
 market_id uuid PRIMARY KEY REFERENCES markets, collateral_ticks bigint NOT NULL,
 yes_supply integer NOT NULL CHECK(yes_supply>=0), no_supply integer NOT NULL,
 CHECK(yes_supply=no_supply AND collateral_ticks=yes_supply*100)
);
CREATE TABLE positions (
 market_id uuid REFERENCES markets, participant_id uuid REFERENCES accounts,
 outcome text CHECK(outcome IN ('YES','NO')), available_qty integer NOT NULL CHECK(available_qty>=0),
 reserved_qty integer NOT NULL CHECK(reserved_qty>=0), cost_ticks bigint NOT NULL DEFAULT 0 CHECK(cost_ticks>=0),
 PRIMARY KEY(market_id,participant_id,outcome)
);
CREATE TABLE orders (
 id uuid PRIMARY KEY, market_id uuid NOT NULL REFERENCES markets, participant_id uuid NOT NULL REFERENCES accounts,
 side text NOT NULL CHECK(side IN ('BUY','SELL')), outcome text NOT NULL CHECK(outcome IN ('YES','NO')),
 limit_tick integer NOT NULL CHECK(limit_tick BETWEEN 1 AND 99),
 original_qty integer NOT NULL CHECK(original_qty BETWEEN 1 AND 1000),
 remaining_qty integer NOT NULL CHECK(remaining_qty BETWEEN 0 AND original_qty),
 status text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX one_offer ON orders(market_id,outcome) WHERE side='SELL';
CREATE TABLE trades (
 buy_order_id uuid PRIMARY KEY REFERENCES orders, sell_order_id uuid NOT NULL REFERENCES orders,
 price_tick integer NOT NULL CHECK(price_tick BETWEEN 1 AND 99), qty integer NOT NULL CHECK(qty>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER immutable_trades BEFORE UPDATE OR DELETE ON trades FOR EACH ROW EXECUTE FUNCTION predict_immutable();
CREATE TABLE operations (
 actor_id uuid REFERENCES accounts, request_key uuid, payload_hash text NOT NULL, result jsonb NOT NULL,
 PRIMARY KEY(actor_id,request_key)
);
ALTER TABLE credit_journal ADD COLUMN market_operation uuid, ADD COLUMN vault_delta bigint NOT NULL DEFAULT 0;
CREATE INDEX journal_market_op ON credit_journal(market_operation);

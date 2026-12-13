-- Additive Part 11 migration: multi-party two-sided limit order book, price-time priority, reserves, and realized P&L.
DROP INDEX IF EXISTS one_offer;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS seq bigint GENERATED ALWAYS AS IDENTITY,
  ADD COLUMN IF NOT EXISTS tif text NOT NULL DEFAULT 'IOC' CHECK (tif IN ('IOC', 'GTC')),
  ADD COLUMN IF NOT EXISTS reserved_ticks bigint NOT NULL DEFAULT 0 CHECK (reserved_ticks >= 0);

CREATE INDEX IF NOT EXISTS orders_book_idx
  ON orders (market_id, outcome, side, status, limit_tick, seq)
  WHERE status IN ('OPEN', 'PARTIAL');

CREATE INDEX IF NOT EXISTS orders_actor_open_idx
  ON orders (market_id, participant_id, status)
  WHERE status IN ('OPEN', 'PARTIAL');

ALTER TABLE trades DROP CONSTRAINT IF EXISTS trades_pkey;
ALTER TABLE trades ADD COLUMN IF NOT EXISTS id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY;
CREATE INDEX IF NOT EXISTS trades_buy_idx ON trades (buy_order_id);
CREATE INDEX IF NOT EXISTS trades_sell_idx ON trades (sell_order_id);
CREATE INDEX IF NOT EXISTS trades_created_idx ON trades (created_at DESC, id DESC);

ALTER TABLE positions
  ADD COLUMN IF NOT EXISTS realized_pnl_ticks bigint NOT NULL DEFAULT 0;

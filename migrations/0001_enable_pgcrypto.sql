CREATE EXTENSION IF NOT EXISTS pgcrypto;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS orders_user_idempotency_key_unique
  ON orders (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

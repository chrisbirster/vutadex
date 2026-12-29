-- This mapping is created only by the Worker. A browser or Stripe email address
-- is never authority over a subscription. No card data or checkout URLs live here.
CREATE TABLE billing_accounts (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  customer_id TEXT UNIQUE,
  live INTEGER NOT NULL CHECK (live IN (0, 1)),
  subscription_id TEXT UNIQUE,
  paid_until INTEGER,
  generation INTEGER NOT NULL DEFAULT 0,
  checkout_key TEXT,
  checkout_period TEXT CHECK (checkout_period IN ('month', 'year')),
  checkout_expires INTEGER,
  checkout_id TEXT UNIQUE,
  attempts INTEGER NOT NULL DEFAULT 1,
  reset_at INTEGER NOT NULL
);

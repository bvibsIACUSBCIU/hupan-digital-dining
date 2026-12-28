-- Standalone simulation. No order, settlement, stock or notification references.
CREATE TABLE IF NOT EXISTS demo_invoices (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  amount_aed_fils INTEGER NOT NULL CHECK (typeof(amount_aed_fils)='integer' AND amount_aed_fils > 0),
  amount_usdt_cents INTEGER NOT NULL CHECK (typeof(amount_usdt_cents)='integer' AND amount_usdt_cents >= 0),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','simulated_confirmed')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  receipt TEXT,
  CHECK (
    (state='pending' AND confirmed_at IS NULL AND receipt IS NULL) OR
    (state='simulated_confirmed' AND confirmed_at IS NOT NULL AND confirmed_at < expires_at AND receipt IS NOT NULL)
  )
);

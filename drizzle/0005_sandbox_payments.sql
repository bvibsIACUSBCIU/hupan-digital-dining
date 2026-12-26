CREATE TABLE IF NOT EXISTS sandbox_payments (
 id TEXT PRIMARY KEY NOT NULL,
 order_id TEXT NOT NULL,
 user_id TEXT NOT NULL,
 amount_aed_fils INTEGER NOT NULL,
 amount_usdt_cents INTEGER NOT NULL,
 quote_basis TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending',
 receipt TEXT,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 confirmed_at INTEGER,
 FOREIGN KEY(order_id) REFERENCES guest_orders(id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS sandbox_payment_one_pending ON sandbox_payments(order_id) WHERE state='pending';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS sandbox_payment_one_confirmation ON sandbox_payments(order_id) WHERE state='simulated_confirmed';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sandbox_payment_user ON sandbox_payments(user_id,created_at);

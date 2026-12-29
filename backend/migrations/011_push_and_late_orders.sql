-- Push notifications. The phone belongs to a login, so logging out also stops its notifications.
ALTER TABLE sessions ADD COLUMN push_token TEXT;
CREATE INDEX sessions_push_idx ON sessions (user_id) WHERE push_token IS NOT NULL;

CREATE TABLE push_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  project_id TEXT NOT NULL,
  client_email TEXT NOT NULL,
  private_key TEXT NOT NULL, -- secret: never sent to anyone
  app_id TEXT NOT NULL,      -- these three are public: the app needs them to register with Firebase
  api_key TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Written together with the order change, sent afterwards. So nothing is lost, and a change that fails sends nothing.
CREATE TABLE notifications (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('customer','shop')), -- which side of the app opens
  order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,         -- a newer notification with the same tag replaces the older one on the phone
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  ring BOOLEAN NOT NULL DEFAULT false,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_try_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_waiting_idx ON notifications (next_try_at) WHERE done_at IS NULL;

-- Orders the shop does not accept.
ALTER TABLE settings ADD COLUMN accept_remind_minutes INTEGER NOT NULL DEFAULT 5 CHECK (accept_remind_minutes BETWEEN 1 AND 240),
  ADD COLUMN accept_cancel_minutes INTEGER DEFAULT 30 CHECK (accept_cancel_minutes BETWEEN 2 AND 1440), -- NULL = never cancel by itself
  ADD CONSTRAINT accept_minutes_order CHECK (accept_cancel_minutes > accept_remind_minutes);
-- All NULL on orders placed before this, so an update never cancels old orders.
ALTER TABLE vendor_orders ADD COLUMN accept_by TIMESTAMPTZ, ADD COLUMN remind_at TIMESTAMPTZ, ADD COLUMN late_at TIMESTAMPTZ;
CREATE INDEX vendor_orders_waiting_idx ON vendor_orders (remind_at) WHERE status = 'placed';

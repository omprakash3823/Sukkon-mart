-- All money is INTEGER paise. All percentages are basis points (bps): 1000 = 10.00%.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  commission_bps INTEGER NOT NULL DEFAULT 1000 CHECK (commission_bps BETWEEN 0 AND 10000),
  upi_id TEXT NOT NULL DEFAULT '',
  upi_name TEXT NOT NULL DEFAULT 'Sukoon Mart',
  upi_qr_url TEXT,
  cod_enabled BOOLEAN NOT NULL DEFAULT true,
  upi_enabled BOOLEAN NOT NULL DEFAULT true,
  -- Who holds the cash on a COD delivery. 'vendor': the shop delivers and keeps the cash, so it
  -- owes the platform commission + delivery fee. 'platform': the platform owes the shop its earning.
  cod_collector TEXT NOT NULL DEFAULT 'vendor' CHECK (cod_collector IN ('vendor','platform')),
  payment_window_minutes INTEGER NOT NULL DEFAULT 30 CHECK (payment_window_minutes BETWEEN 5 AND 1440),
  support_phone TEXT NOT NULL DEFAULT ''
);
INSERT INTO settings (id) VALUES (1);

CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  is_blocked BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE admins (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE otp_codes (
  id SERIAL PRIMARY KEY,
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX otp_phone_idx ON otp_codes (phone, created_at DESC);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  admin_id INTEGER REFERENCES admins(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(user_id, admin_id) = 1)
);

CREATE TABLE delivery_areas (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  pincode TEXT NOT NULL UNIQUE CHECK (pincode ~ '^[1-9][0-9]{5}$'),
  delivery_fee INTEGER NOT NULL DEFAULT 2500 CHECK (delivery_fee >= 0),
  free_above INTEGER CHECK (free_above >= 0),
  min_order INTEGER NOT NULL DEFAULT 0 CHECK (min_order >= 0),
  eta_minutes INTEGER NOT NULL DEFAULT 20 CHECK (eta_minutes > 0),
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE vendors (
  id SERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
  store_name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  address TEXT NOT NULL,
  pincode TEXT NOT NULL,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  gstin TEXT NOT NULL DEFAULT '',
  fssai TEXT NOT NULL DEFAULT '',
  payout_upi TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','suspended')),
  status_note TEXT NOT NULL DEFAULT '',
  commission_bps INTEGER CHECK (commission_bps BETWEEN 0 AND 10000), -- NULL = use global rate
  is_platform_store BOOLEAN NOT NULL DEFAULT false,
  is_open BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_platform_store ON vendors (is_platform_store) WHERE is_platform_store;
CREATE TABLE vendor_areas (
  vendor_id INTEGER NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  area_id INTEGER NOT NULL REFERENCES delivery_areas(id) ON DELETE CASCADE,
  PRIMARY KEY (vendor_id, area_id)
);

CREATE TABLE categories (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  image_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true
);
CREATE TABLE products (
  id SERIAL PRIMARY KEY,
  vendor_id INTEGER NOT NULL REFERENCES vendors(id),
  category_id INTEGER NOT NULL REFERENCES categories(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL,
  mrp INTEGER NOT NULL CHECK (mrp > 0),
  price INTEGER NOT NULL CHECK (price > 0),
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  image_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_blocked BOOLEAN NOT NULL DEFAULT false, -- set by admin; vendor cannot undo
  is_deleted BOOLEAN NOT NULL DEFAULT false, -- soft delete keeps order history intact
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (price <= mrp)
);
CREATE INDEX products_vendor_idx ON products (vendor_id) WHERE NOT is_deleted;
CREATE INDEX products_category_idx ON products (category_id) WHERE NOT is_deleted;
CREATE INDEX products_name_trgm ON products USING gin (name gin_trgm_ops);

CREATE TABLE addresses (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Home',
  recipient TEXT NOT NULL,
  phone TEXT NOT NULL,
  line1 TEXT NOT NULL,
  landmark TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL,
  pincode TEXT NOT NULL,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX addresses_user_idx ON addresses (user_id);

-- One checkout = one order. It is split into one vendor_order per shop.
CREATE TABLE orders (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  idempotency_key TEXT NOT NULL,
  address JSONB NOT NULL, -- snapshot
  subtotal INTEGER NOT NULL,
  delivery_fee INTEGER NOT NULL,
  total INTEGER NOT NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cod','upi')),
  payment_status TEXT NOT NULL CHECK (payment_status IN ('cod','awaiting','submitted','verified','rejected')),
  payment_due_at TIMESTAMPTZ,
  eta_minutes INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key),
  CHECK (total = subtotal + delivery_fee)
);
CREATE INDEX orders_user_idx ON orders (user_id, id DESC);
CREATE INDEX orders_due_idx ON orders (payment_due_at) WHERE payment_status IN ('awaiting','rejected');

CREATE TABLE vendor_orders (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  vendor_id INTEGER NOT NULL REFERENCES vendors(id),
  status TEXT NOT NULL CHECK (status IN
    ('awaiting_payment','placed','accepted','packed','out_for_delivery','delivered','cancelled','refunded')),
  subtotal INTEGER NOT NULL,
  delivery_share INTEGER NOT NULL,
  total INTEGER NOT NULL,
  commission_bps INTEGER NOT NULL,  -- rate frozen when the order was placed
  commission INTEGER NOT NULL,
  vendor_earning INTEGER NOT NULL,
  cancel_reason TEXT NOT NULL DEFAULT '',
  delivery_partner_id INTEGER,      -- reserved for the future delivery-partner module
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id, vendor_id),
  CHECK (total = subtotal + delivery_share),
  CHECK (subtotal = commission + vendor_earning)
);
CREATE INDEX vendor_orders_vendor_idx ON vendor_orders (vendor_id, id DESC);
CREATE TABLE order_items (
  id SERIAL PRIMARY KEY,
  vendor_order_id INTEGER NOT NULL REFERENCES vendor_orders(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  image_url TEXT,
  mrp INTEGER NOT NULL,
  price INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  line_total INTEGER NOT NULL,
  CHECK (line_total = price * qty)
);
CREATE INDEX order_items_vo_idx ON order_items (vendor_order_id);
CREATE TABLE order_events (
  id SERIAL PRIMARY KEY,
  vendor_order_id INTEGER NOT NULL REFERENCES vendor_orders(id),
  status TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('customer','vendor','admin','system')),
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX order_events_vo_idx ON order_events (vendor_order_id);

CREATE TABLE payments (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  amount INTEGER NOT NULL,
  utr TEXT NOT NULL,
  screenshot TEXT, -- private file name, never served publicly; optional
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','verified','rejected')),
  note TEXT NOT NULL DEFAULT '',
  reviewed_by INTEGER REFERENCES admins(id),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX payments_order_idx ON payments (order_id);
-- The same bank reference can never back two live payments.
CREATE UNIQUE INDEX payments_utr_live ON payments (utr) WHERE status <> 'rejected';

CREATE TABLE refunds (
  id SERIAL PRIMARY KEY,
  vendor_order_id INTEGER NOT NULL UNIQUE REFERENCES vendor_orders(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processed','dismissed')),
  reason TEXT NOT NULL DEFAULT '',
  reference TEXT NOT NULL DEFAULT '',
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-only books. Balance = SUM(amount). Vendor: positive = platform owes the shop.
CREATE TABLE vendor_ledger (
  id SERIAL PRIMARY KEY,
  vendor_id INTEGER NOT NULL REFERENCES vendors(id),
  vendor_order_id INTEGER REFERENCES vendor_orders(id),
  type TEXT NOT NULL CHECK (type IN
    ('sale','commission','cod_cash_held','sale_reversal','commission_reversal','payout','settlement')),
  amount INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (vendor_order_id, type)
);
CREATE INDEX vendor_ledger_vendor_idx ON vendor_ledger (vendor_id, id DESC);
CREATE TABLE platform_ledger (
  id SERIAL PRIMARY KEY,
  vendor_order_id INTEGER NOT NULL REFERENCES vendor_orders(id),
  type TEXT NOT NULL CHECK (type IN
    ('commission','delivery_fee','commission_reversal','delivery_fee_reversal')),
  amount INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (vendor_order_id, type)
);

-- ---------- app versions ----------
-- Version codes, not names. Empty means: nobody has to update.
ALTER TABLE settings
  ADD COLUMN min_app_version INTEGER CHECK (min_app_version > 0),
  ADD COLUMN latest_app_version INTEGER CHECK (latest_app_version > 0),
  ADD CONSTRAINT app_versions_order CHECK (min_app_version IS NULL OR latest_app_version >= min_app_version);

-- ---------- mobile codes and limits on cash orders ----------
ALTER TABLE settings
  ADD COLUMN phone_check TEXT NOT NULL DEFAULT 'off' CHECK (phone_check IN ('off','cod','all')),
  ADD COLUMN cod_max_open INTEGER DEFAULT 3 CHECK (cod_max_open BETWEEN 1 AND 50), -- cash orders one customer may have at the same time
  ADD COLUMN cod_max_amount INTEGER CHECK (cod_max_amount > 0);
ALTER TABLE users
  ADD COLUMN phone_verified_at TIMESTAMPTZ,
  ADD COLUMN cod_blocked BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE otp_codes (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX otp_phone_idx ON otp_codes (phone, created_at DESC);
CREATE INDEX otp_user_idx ON otp_codes (user_id, created_at DESC);
-- In tables of their own, so that no other query can send the keys anywhere by accident.
CREATE TABLE sms_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  auth_key TEXT NOT NULL,
  template_id TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- online payment (Razorpay) ----------
CREATE TABLE gateway_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  key_id TEXT NOT NULL,
  key_secret TEXT NOT NULL,
  webhook_secret TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE settings ADD COLUMN online_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE orders DROP CONSTRAINT orders_payment_method_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_method_check CHECK (payment_method IN ('cod','upi','online'));
-- One page at Razorpay where one order can be paid. It stays 'open' until Razorpay says that it is paid or closed.
CREATE TABLE payment_links (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  link_id TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','closed')),
  checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX payment_links_open ON payment_links (order_id) WHERE status = 'open';

-- ---------- problems with an order ----------
CREATE TABLE complaints (
  id SERIAL PRIMARY KEY,
  vendor_order_id INTEGER NOT NULL REFERENCES vendor_orders(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('missing','wrong','damaged','expired','late','other')),
  detail TEXT NOT NULL,
  photo TEXT, -- private file name
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','solved','declined')),
  reply TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX complaints_open ON complaints (vendor_order_id) WHERE status = 'open';
CREATE INDEX complaints_order_idx ON complaints (vendor_order_id);
CREATE INDEX complaints_user_idx ON complaints (user_id);

-- ---------- food licence and product details ----------
ALTER TABLE categories ADD COLUMN is_food BOOLEAN NOT NULL DEFAULT false;
-- A first guess for what is there now; the admin can change it.
UPDATE categories SET is_food = name !~* '(soap|clean|personal|care|household|house|beauty|cosmetic|hygiene|laundry|detergent|stationery|pet|toy|electr|kitchenware|pooja|puja|medicine|pharma)';
ALTER TABLE products
  ADD COLUMN manufacturer TEXT NOT NULL DEFAULT '',
  ADD COLUMN origin_country TEXT NOT NULL DEFAULT '',
  ADD COLUMN shelf_life TEXT NOT NULL DEFAULT '',
  ADD COLUMN food_type TEXT NOT NULL DEFAULT '' CHECK (food_type IN ('','veg','nonveg')),
  ADD COLUMN expires_on DATE;

-- ---------- shop hours ----------
ALTER TABLE vendors
  ADD COLUMN open_time TIME,
  ADD COLUMN close_time TIME,
  ADD CONSTRAINT vendor_hours CHECK (num_nonnulls(open_time, close_time) = 0 OR (num_nonnulls(open_time, close_time) = 2 AND open_time <> close_time));
-- is_open is the shop's own switch. With hours, the shop also closes and opens by itself. Hours may pass midnight.
CREATE FUNCTION shop_open(v vendors) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT v.is_open AND (v.open_time IS NULL OR CASE WHEN v.open_time < v.close_time THEN t >= v.open_time AND t < v.close_time ELSE t >= v.open_time OR t < v.close_time END)
  FROM (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::time AS t) x
$$;

-- ---------- crashes of the app ----------
-- The same crash in the same version is one row with a count. Nothing here says whose phone it was.
CREATE TABLE crashes (
  fingerprint TEXT NOT NULL,
  app TEXT NOT NULL,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  trace TEXT NOT NULL,
  device TEXT NOT NULL,
  android TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  first_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (fingerprint, app, version)
);

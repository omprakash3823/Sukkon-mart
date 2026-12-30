-- Failed deliveries, payout details, orders for later, rider pay and place, messages to customers, wallet and referrals.

-- ---------- alerts for you ----------
ALTER TABLE settings ADD COLUMN alert_email TEXT NOT NULL DEFAULT ''; -- '' = the email of your own store's login

-- ---------- where money is sent ----------
ALTER TABLE users ADD COLUMN refund_upi TEXT NOT NULL DEFAULT '';
ALTER TABLE vendors ADD COLUMN bank_holder TEXT NOT NULL DEFAULT '', ADD COLUMN bank_account TEXT NOT NULL DEFAULT '', ADD COLUMN bank_ifsc TEXT NOT NULL DEFAULT '',
  ADD CONSTRAINT vendors_bank_complete CHECK ((bank_holder = '') = (bank_account = '') AND (bank_account = '') = (bank_ifsc = ''));

-- ---------- deliveries that did not succeed ----------
-- The order goes back to 'packed', so it can be sent again or cancelled. The reason stays until it leaves again.
ALTER TABLE vendor_orders ADD COLUMN failed_deliveries INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN delivery_problem TEXT CHECK (delivery_problem IN ('not_home','refused','address','other')),
  ADD COLUMN ring_at TIMESTAMPTZ; -- ordered while the shop was closed: ring when it opens

-- ---------- shops that are closed now but open later ----------
CREATE FUNCTION shop_open_at(v vendors, at TIMESTAMPTZ) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT v.is_open AND (v.open_time IS NULL OR CASE WHEN v.open_time < v.close_time THEN t >= v.open_time AND t < v.close_time ELSE t >= v.open_time OR t < v.close_time END)
  FROM (SELECT (at AT TIME ZONE 'Asia/Kolkata')::time AS t) x
$$;
CREATE OR REPLACE FUNCTION shop_open(v vendors) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT shop_open_at(v, now()) $$;
-- When a shop with opening hours opens next. NULL when it is open now, or was closed by hand.
CREATE FUNCTION shop_opens_next(v vendors) RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN v.is_open AND NOT shop_open(v) THEN
    ((n.d::date + CASE WHEN v.open_time > n.d::time THEN 0 ELSE 1 END) + v.open_time) AT TIME ZONE 'Asia/Kolkata' END
  FROM (SELECT now() AT TIME ZONE 'Asia/Kolkata' AS d) n
$$;
-- Closed now, but one of the delivery times falls in its opening hours. Those are the same every day.
CREATE FUNCTION shop_takes_later(v vendors) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT v.is_open AND NOT shop_open(v) AND EXISTS (SELECT 1 FROM delivery_slots s
    WHERE s.is_active AND shop_open_at(v, (date '2026-01-01' + s.start_time) AT TIME ZONE 'Asia/Kolkata'))
$$;

-- ---------- delivery people: pay, and where they are ----------
ALTER TABLE riders ADD COLUMN pay_per_delivery INTEGER NOT NULL DEFAULT 0 CHECK (pay_per_delivery >= 0);
-- What a rider has earned: + per delivery, - paid out. Append-only.
CREATE TABLE rider_pay (
  id SERIAL PRIMARY KEY,
  rider_id INTEGER NOT NULL REFERENCES riders(id),
  vendor_order_id INTEGER UNIQUE REFERENCES vendor_orders(id),
  amount INTEGER NOT NULL CHECK (amount <> 0),
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX rider_pay_rider_idx ON rider_pay (rider_id, id DESC);
-- Only the last place, and only while someone has an order with them.
CREATE TABLE rider_places (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- messages to all customers, and the list in the app ----------
ALTER TABLE users ADD COLUMN wants_offers BOOLEAN NOT NULL DEFAULT true;
CREATE TABLE broadcasts (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  product_id INTEGER REFERENCES products(id),
  pincodes TEXT[] NOT NULL DEFAULT '{}', -- empty = everyone
  people INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE notifications ADD COLUMN broadcast_id INTEGER REFERENCES broadcasts(id) ON DELETE CASCADE, ADD COLUMN seen_at TIMESTAMPTZ;
UPDATE notifications SET seen_at = now(); -- old ones are not news
CREATE INDEX notifications_list_idx ON notifications (user_id, side, id DESC);

-- ---------- wallet and referrals ----------
-- Like a coupon, the platform pays for wallet money: shops earn, and bill, the full price.
ALTER TABLE settings ADD COLUMN referral_reward INTEGER NOT NULL DEFAULT 0 CHECK (referral_reward >= 0), -- for who invites; both 0 = off
  ADD COLUMN referral_welcome INTEGER NOT NULL DEFAULT 0 CHECK (referral_welcome >= 0),                   -- for the friend
  ADD COLUMN referral_min_order INTEGER NOT NULL DEFAULT 0 CHECK (referral_min_order >= 0),
  ADD COLUMN wallet_max_bps INTEGER NOT NULL DEFAULT 5000 CHECK (wallet_max_bps BETWEEN 0 AND 9000);      -- the part of an order it can pay
ALTER TABLE users ADD COLUMN referral_code TEXT UNIQUE, ADD COLUMN referred_by INTEGER REFERENCES users(id), ADD COLUMN referral_done_at TIMESTAMPTZ;
CREATE INDEX users_referred_by_idx ON users (referred_by) WHERE referred_by IS NOT NULL;
CREATE TABLE wallet_ledger (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('referral','welcome','spent','returned','admin')),
  amount INTEGER NOT NULL CHECK (amount <> 0),
  order_id INTEGER REFERENCES orders(id),
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX wallet_ledger_user_idx ON wallet_ledger (user_id, id DESC);
ALTER TABLE orders ADD COLUMN wallet INTEGER NOT NULL DEFAULT 0 CHECK (wallet >= 0);
ALTER TABLE vendor_orders ADD COLUMN wallet INTEGER NOT NULL DEFAULT 0 CHECK (wallet >= 0);
ALTER TABLE orders DROP CONSTRAINT orders_total_check, ADD CONSTRAINT orders_total_check CHECK (total = subtotal + delivery_fee - discount - wallet);
ALTER TABLE vendor_orders DROP CONSTRAINT vendor_orders_total_check, ADD CONSTRAINT vendor_orders_total_check CHECK (total = subtotal + delivery_share - discount - wallet);
ALTER TABLE platform_ledger DROP CONSTRAINT platform_ledger_type_check;
ALTER TABLE platform_ledger ADD CONSTRAINT platform_ledger_type_check CHECK (type IN
  ('commission','delivery_fee','coupon','wallet','commission_reversal','delivery_fee_reversal','coupon_reversal','wallet_reversal'));

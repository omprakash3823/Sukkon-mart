-- ---------- sizes, colours, brands and photos ----------
-- Every size or colour is a product of its own, with its own price and stock. group_id ties them together, so carts, orders,
-- stock and bills work as before. A product without other sizes is a group of one.
ALTER TABLE products
  ADD COLUMN group_id INTEGER REFERENCES products(id),
  ADD COLUMN color TEXT NOT NULL DEFAULT '',
  ADD COLUMN brand TEXT NOT NULL DEFAULT '',
  ADD COLUMN images TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(images) <= 6), -- besides image_url, which stays the main photo
  ADD COLUMN rating_avg NUMERIC(3,2),
  ADD COLUMN rating_count INTEGER NOT NULL DEFAULT 0;
UPDATE products SET group_id = id;
ALTER TABLE products ALTER COLUMN group_id SET NOT NULL;
CREATE FUNCTION product_own_group() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.group_id := coalesce(NEW.group_id, NEW.id); RETURN NEW; END $$;
CREATE TRIGGER product_own_group BEFORE INSERT ON products FOR EACH ROW EXECUTE FUNCTION product_own_group();
CREATE UNIQUE INDEX products_option_once ON products (group_id, lower(color), lower(unit)) WHERE NOT is_deleted;

-- ---------- reviews: one per customer and product, whatever the size ----------
CREATE TABLE reviews (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES products(id),
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body TEXT NOT NULL DEFAULT '',
  is_hidden BOOLEAN NOT NULL DEFAULT false, -- set by admin
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, group_id)
);
CREATE INDEX reviews_group_idx ON reviews (group_id, id DESC);

-- ---------- coupons ----------
-- The platform pays for a coupon: shops earn, and bill, the full price.
CREATE TABLE coupons (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{3,20}$'),
  title TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('percent','flat')),
  value INTEGER NOT NULL CHECK (value > 0), -- basis points, or paise
  max_discount INTEGER CHECK (max_discount > 0),
  min_subtotal INTEGER NOT NULL DEFAULT 0 CHECK (min_subtotal >= 0),
  starts_on DATE,
  ends_on DATE, -- the last day it works
  total_limit INTEGER CHECK (total_limit > 0),
  per_user_limit INTEGER CHECK (per_user_limit > 0),
  first_order_only BOOLEAN NOT NULL DEFAULT false,
  is_listed BOOLEAN NOT NULL DEFAULT true, -- shown in the cart; otherwise someone has to know the code
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (kind <> 'percent' OR value <= 9000),
  CHECK (ends_on >= starts_on)
);

-- ---------- delivery times to choose ----------
CREATE TABLE delivery_slots (
  id SERIAL PRIMARY KEY,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  max_orders INTEGER CHECK (max_orders > 0), -- per day; NULL = no limit
  is_active BOOLEAN NOT NULL DEFAULT true,
  CHECK (end_time > start_time)
);

ALTER TABLE orders
  ADD COLUMN discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
  ADD COLUMN coupon_id INTEGER REFERENCES coupons(id),
  ADD COLUMN coupon_code TEXT NOT NULL DEFAULT '',
  ADD COLUMN slot_id INTEGER REFERENCES delivery_slots(id) ON DELETE SET NULL,
  ADD COLUMN slot_start TIMESTAMPTZ,
  ADD COLUMN slot_end TIMESTAMPTZ;
CREATE INDEX orders_coupon_idx ON orders (coupon_id) WHERE coupon_id IS NOT NULL;
CREATE INDEX orders_slot_idx ON orders (slot_id, slot_start) WHERE slot_id IS NOT NULL;
ALTER TABLE vendor_orders ADD COLUMN discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0);
DO $$ DECLARE c TEXT; BEGIN
  SELECT conname INTO STRICT c FROM pg_constraint WHERE conrelid='orders'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%total = %';
  EXECUTE format('ALTER TABLE orders DROP CONSTRAINT %I', c);
  SELECT conname INTO STRICT c FROM pg_constraint WHERE conrelid='vendor_orders'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%(total = %';
  EXECUTE format('ALTER TABLE vendor_orders DROP CONSTRAINT %I', c);
END $$;
ALTER TABLE orders ADD CONSTRAINT orders_total_check CHECK (total = subtotal + delivery_fee - discount);
ALTER TABLE vendor_orders ADD CONSTRAINT vendor_orders_total_check CHECK (total = subtotal + delivery_share - discount);
ALTER TABLE platform_ledger DROP CONSTRAINT platform_ledger_type_check;
ALTER TABLE platform_ledger ADD CONSTRAINT platform_ledger_type_check CHECK (type IN
  ('commission','delivery_fee','coupon','commission_reversal','delivery_fee_reversal','coupon_reversal'));

-- ---------- delivery people ----------
CREATE TABLE riders (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  vendor_id INTEGER REFERENCES vendors(id), -- NULL: works for Sukoon Mart and can deliver for any shop
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX riders_once ON riders (user_id, coalesce(vendor_id, 0));
ALTER TABLE vendor_orders ADD CONSTRAINT vendor_orders_rider_fk FOREIGN KEY (delivery_partner_id) REFERENCES riders(id);
CREATE INDEX vendor_orders_rider_idx ON vendor_orders (delivery_partner_id, id DESC) WHERE delivery_partner_id IS NOT NULL;
-- Cash a rider carries: + collected at the door, - handed over. Append-only.
CREATE TABLE rider_cash (
  id SERIAL PRIMARY KEY,
  rider_id INTEGER NOT NULL REFERENCES riders(id),
  vendor_order_id INTEGER UNIQUE REFERENCES vendor_orders(id),
  amount INTEGER NOT NULL CHECK (amount <> 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX rider_cash_rider_idx ON rider_cash (rider_id, id DESC);
ALTER TABLE order_events DROP CONSTRAINT order_events_actor_check;
ALTER TABLE order_events ADD CONSTRAINT order_events_actor_check CHECK (actor IN ('customer','vendor','admin','system','rider'));

-- ---------- returns and replacements ----------
ALTER TABLE settings ADD COLUMN return_days INTEGER NOT NULL DEFAULT 0 CHECK (return_days BETWEEN 0 AND 60), -- 0 = no returns
  ADD COLUMN support_whatsapp TEXT NOT NULL DEFAULT '';
ALTER TABLE categories ADD COLUMN is_returnable BOOLEAN NOT NULL DEFAULT true;
UPDATE categories SET is_returnable = NOT is_food;
CREATE TABLE returns (
  id SERIAL PRIMARY KEY,
  vendor_order_id INTEGER NOT NULL REFERENCES vendor_orders(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('return','replace')),
  detail TEXT NOT NULL,
  photo TEXT, -- private file name
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','collected','done','declined','withdrawn')),
  reply TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX returns_open ON returns (vendor_order_id) WHERE status IN ('requested','approved','collected');
CREATE INDEX returns_order_idx ON returns (vendor_order_id);
CREATE TABLE return_items (
  return_id INTEGER NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
  order_item_id INTEGER NOT NULL REFERENCES order_items(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  PRIMARY KEY (return_id, order_item_id)
);

-- ---------- banners on the home page ----------
CREATE TABLE banners (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  image_url TEXT NOT NULL,
  link_type TEXT NOT NULL DEFAULT 'none' CHECK (link_type IN ('none','category','product','search')),
  link_value TEXT NOT NULL DEFAULT '',
  pincodes TEXT[] NOT NULL DEFAULT '{}', -- empty = everywhere
  starts_on DATE,
  ends_on DATE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  CHECK (ends_on >= starts_on)
);

-- ---------- wish list, and "tell me when it is back" ----------
CREATE TABLE wishlist (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, product_id)
);
CREATE TABLE stock_alerts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, product_id)
);
CREATE INDEX stock_alerts_product_idx ON stock_alerts (product_id);
ALTER TABLE notifications ADD COLUMN product_id INTEGER REFERENCES products(id);
ALTER TABLE notifications DROP CONSTRAINT notifications_side_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_side_check CHECK (side IN ('customer','shop','rider'));
-- In the database, because stock comes back in many ways: the shop, an upload, a cancelled order.
CREATE FUNCTION tell_back_in_stock() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  WITH waiting AS (DELETE FROM stock_alerts WHERE product_id = NEW.id RETURNING user_id)
  INSERT INTO notifications (user_id, side, product_id, tag, title, body)
    SELECT user_id, 'customer', NEW.id, 'stock-' || NEW.id, 'Back in stock', concat_ws(', ', NEW.name, nullif(NEW.color, ''), NEW.unit) FROM waiting;
  RETURN NULL;
END $$;
CREATE TRIGGER tell_back_in_stock AFTER UPDATE ON products FOR EACH ROW
  WHEN (NEW.stock > 0 AND NEW.is_active AND NOT NEW.is_blocked AND NOT NEW.is_deleted AND NOT (OLD.stock > 0 AND OLD.is_active AND NOT OLD.is_blocked))
  EXECUTE FUNCTION tell_back_in_stock();

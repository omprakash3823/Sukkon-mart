-- Delivery people who are online are asked about orders near them; the first to accept brings it. And they must be at the shop to see their pickup code.
ALTER TABLE settings ADD COLUMN offer_deliveries BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN offer_km INTEGER NOT NULL DEFAULT 5 CHECK (offer_km BETWEEN 1 AND 100),
  ADD COLUMN pickup_meters INTEGER DEFAULT 200 CHECK (pickup_meters BETWEEN 50 AND 5000); -- NULL: the place is not checked
ALTER TABLE vendor_orders ADD COLUMN at_shop_at TIMESTAMPTZ;
-- Who has already collected the goods, or was told their code before, is not held up.
UPDATE vendor_orders SET at_shop_at = now() WHERE delivery_partner_id IS NOT NULL AND status IN ('accepted', 'packed');
-- A row means online. Only the last place, deleted when they go offline.
CREATE TABLE rider_duty (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE delivery_offers (
  vendor_order_id INTEGER NOT NULL REFERENCES vendor_orders(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rider_id INTEGER NOT NULL REFERENCES riders(id) ON DELETE CASCADE,
  declined BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (vendor_order_id, user_id)
);
CREATE INDEX delivery_offers_user_idx ON delivery_offers (user_id);

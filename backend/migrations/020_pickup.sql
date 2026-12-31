-- Collecting an order: the delivery person says a code, the shop types it in, and then a photo of the goods is added.
ALTER TABLE settings ADD COLUMN pickup_check BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE vendor_orders ADD COLUMN pickup_code TEXT, ADD COLUMN pickup_code_tries INTEGER NOT NULL DEFAULT 0, ADD COLUMN handed_at TIMESTAMPTZ, ADD COLUMN pickup_photo TEXT;
-- Orders that already have a delivery person but have not left yet.
UPDATE vendor_orders SET pickup_code = (1000 + floor(random() * 9000))::int::text WHERE delivery_partner_id IS NOT NULL AND status IN ('accepted', 'packed');

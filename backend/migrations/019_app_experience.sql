-- A payment can also be a problem (money taken twice, or an order that stayed unpaid).
ALTER TABLE complaints DROP CONSTRAINT complaints_kind_check,
  ADD CONSTRAINT complaints_kind_check CHECK (kind IN ('missing','wrong','damaged','expired','late','payment','other'));

-- Logging in with a code by SMS, only for numbers that were confirmed before. Off until the owner turns it on.
ALTER TABLE settings ADD COLUMN sms_login BOOLEAN NOT NULL DEFAULT false;

-- What sells, what people buy together and what someone bought before.
CREATE INDEX order_items_product_idx ON order_items (product_id);

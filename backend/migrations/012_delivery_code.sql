-- The customer reads this code out at the door; the shop needs it to mark the order delivered.
ALTER TABLE settings ADD COLUMN delivery_code_enabled BOOLEAN NOT NULL DEFAULT false; -- off until the shops have an app that asks for it
ALTER TABLE vendor_orders ADD COLUMN delivery_code TEXT, -- made when the order goes out; NULL = not needed. Never sent to the shop
  ADD COLUMN delivery_code_tries INTEGER NOT NULL DEFAULT 0;

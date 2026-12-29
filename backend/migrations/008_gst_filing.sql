-- E-invoices, files for the GST portal, and taking items out of an order before it leaves.

-- A bill to a registered business must carry its registered address; the goods can go somewhere else.
ALTER TABLE users ADD COLUMN business_address TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN buyer_address TEXT NOT NULL DEFAULT '';

-- E-invoicing is compulsory above a turnover limit, so each seller switches it on. Bills from before that moment don't need one.
ALTER TABLE settings ADD COLUMN einvoice_from TIMESTAMPTZ;
ALTER TABLE vendors ADD COLUMN einvoice_from TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN irn TEXT UNIQUE, ADD COLUMN irn_date TEXT, ADD COLUMN irn_qr TEXT; -- what the government portal returned

-- What the shop could not supply. The order itself always shows what is really being sent.
CREATE TABLE order_removals (
  id SERIAL PRIMARY KEY,
  vendor_order_id INTEGER NOT NULL REFERENCES vendor_orders(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX order_removals_vo_idx ON order_removals (vendor_order_id);

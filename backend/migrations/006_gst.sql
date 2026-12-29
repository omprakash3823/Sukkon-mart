-- GST: seller details, HSN and rate per product, and numbered bills. All rates are basis points; prices already include GST.
ALTER TABLE vendors ADD COLUMN gst_scheme TEXT NOT NULL DEFAULT 'regular' CHECK (gst_scheme IN ('regular','composition')); -- only matters with a GSTIN
ALTER TABLE vendors ADD COLUMN gst_enrolment TEXT NOT NULL DEFAULT ''; -- GST portal enrolment number of a shop without a GSTIN
ALTER TABLE vendors ADD COLUMN state_code TEXT;         -- NULL = from the GSTIN, or worked out from the pincode
ALTER TABLE delivery_areas ADD COLUMN state_code TEXT;  -- NULL = worked out from the pincode

ALTER TABLE products ADD COLUMN hsn TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN gst_bps INTEGER CHECK (gst_bps BETWEEN 0 AND 10000); -- NULL = not filled in yet

ALTER TABLE settings ADD COLUMN gst_rates INTEGER[] NOT NULL DEFAULT '{0,500,1800,4000}'; -- what vendors can choose from
ALTER TABLE settings ADD COLUMN business_name TEXT NOT NULL DEFAULT '';
ALTER TABLE settings ADD COLUMN business_address TEXT NOT NULL DEFAULT '';
ALTER TABLE settings ADD COLUMN business_gstin TEXT NOT NULL DEFAULT '';
ALTER TABLE settings ADD COLUMN delivery_gst_bps INTEGER CHECK (delivery_gst_bps BETWEEN 0 AND 10000);
ALTER TABLE settings ADD COLUMN delivery_sac TEXT NOT NULL DEFAULT '996813';
ALTER TABLE settings ADD COLUMN invoices_from TIMESTAMPTZ NOT NULL DEFAULT now(); -- older orders get no bill: its date would be wrong

-- Never edited or deleted. `data` is a full copy of what was printed, so later changes to a shop or product don't alter it.
CREATE TABLE invoices (
  id SERIAL PRIMARY KEY,
  vendor_order_id INTEGER NOT NULL REFERENCES vendor_orders(id),
  seller TEXT NOT NULL CHECK (seller IN ('shop','platform')), -- the shop bills the goods, the platform bills the delivery fee
  kind TEXT NOT NULL CHECK (kind IN ('invoice','credit_note')),
  number TEXT NOT NULL UNIQUE CHECK (length(number) <= 16),   -- 16 is the GST limit
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  data JSONB NOT NULL,
  UNIQUE (vendor_order_id, seller, kind)
);
-- One running number per seller, kind and financial year. Updated in the same transaction as the bill, so there are no gaps.
CREATE TABLE invoice_counters (series TEXT PRIMARY KEY, last INTEGER NOT NULL);

-- Short-lived links, so a phone can open a bill in its own PDF viewer without the login token.
CREATE TABLE invoice_links (
  token_hash TEXT PRIMARY KEY,
  invoice_ids INTEGER[] NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

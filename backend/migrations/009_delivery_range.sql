-- How far a shop delivers. Your own store goes everywhere; other shops stay within settings.max_radius_km of their location,
-- unless you approve a longer distance for a monthly charge. This replaces the hand-ticked vendor_areas, which is no longer read.
ALTER TABLE settings ADD COLUMN max_radius_km INTEGER NOT NULL DEFAULT 10 CHECK (max_radius_km BETWEEN 1 AND 100);
ALTER TABLE vendors ADD COLUMN delivery_km INTEGER NOT NULL DEFAULT 10 CHECK (delivery_km BETWEEN 1 AND 500); -- the shop's own choice; the limit is applied when it is used
ALTER TABLE delivery_areas ADD COLUMN lat DOUBLE PRECISION, ADD COLUMN lng DOUBLE PRECISION; -- the middle of the area

-- pending -> offered (you set the charge) -> active (the shop agreed) -> ended. A free one skips 'offered'.
CREATE TABLE range_requests (
  id SERIAL PRIMARY KEY,
  vendor_id INTEGER NOT NULL REFERENCES vendors(id),
  km INTEGER NOT NULL CHECK (km BETWEEN 1 AND 500),
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','offered','active','rejected','withdrawn','ended')),
  monthly_fee INTEGER NOT NULL DEFAULT 0 CHECK (monthly_fee >= 0), -- without GST
  note TEXT NOT NULL DEFAULT '',
  started_on DATE, -- charged on this day, then every month
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status <> 'active' OR started_on IS NOT NULL)
);
CREATE UNIQUE INDEX range_requests_open ON range_requests (vendor_id) WHERE status IN ('pending','offered');
CREATE UNIQUE INDEX range_requests_active ON range_requests (vendor_id) WHERE status = 'active';
CREATE INDEX range_requests_vendor_idx ON range_requests (vendor_id, id DESC);

ALTER TABLE vendor_ledger ADD COLUMN range_id INTEGER REFERENCES range_requests(id), ADD COLUMN range_from DATE, ADD COLUMN gst_bps INTEGER; -- gst_bps: NULL = no GST charged
CREATE UNIQUE INDEX vendor_ledger_range_once ON vendor_ledger (range_id, type, range_from) WHERE range_id IS NOT NULL;
ALTER TABLE vendor_ledger DROP CONSTRAINT vendor_ledger_type_check;
ALTER TABLE vendor_ledger ADD CONSTRAINT vendor_ledger_type_check CHECK (type IN
  ('sale','commission','commission_gst','tcs','cod_cash_held','sale_reversal','commission_reversal','commission_gst_reversal','tcs_reversal','payout','settlement','range_fee','range_fee_gst'));

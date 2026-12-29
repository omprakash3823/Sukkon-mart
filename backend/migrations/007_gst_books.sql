-- GST on commission, TCS, business buyers, refunds of single items, and the monthly books.
ALTER TABLE settings ADD COLUMN commission_gst_bps INTEGER NOT NULL DEFAULT 1800 CHECK (commission_gst_bps BETWEEN 0 AND 10000); -- only used with a business GSTIN
ALTER TABLE settings ADD COLUMN commission_sac TEXT NOT NULL DEFAULT '998599';
-- 'collected': only when the customer's money comes to the platform. 'all': also when the shop keeps the COD cash.
ALTER TABLE settings ADD COLUMN tcs_mode TEXT NOT NULL DEFAULT 'off' CHECK (tcs_mode IN ('off','collected','all'));
ALTER TABLE settings ADD COLUMN tcs_bps INTEGER NOT NULL DEFAULT 50 CHECK (tcs_bps BETWEEN 0 AND 200); -- 2% is the most the Act allows
ALTER TABLE settings ADD COLUMN tcs_gstin TEXT NOT NULL DEFAULT '';

-- Business buyers. The last one used is offered again on the next order.
ALTER TABLE users ADD COLUMN business_gstin TEXT NOT NULL DEFAULT '', ADD COLUMN business_name TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN buyer_gstin TEXT NOT NULL DEFAULT '', ADD COLUMN buyer_name TEXT NOT NULL DEFAULT '';

-- GST on commission comes out of what the shop earns.
ALTER TABLE vendor_orders ADD COLUMN commission_gst_bps INTEGER, ADD COLUMN commission_gst INTEGER NOT NULL DEFAULT 0; -- NULL rate = not charged
DO $$ DECLARE c TEXT; BEGIN
  SELECT conname INTO STRICT c FROM pg_constraint WHERE conrelid='vendor_orders'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%vendor_earning%';
  EXECUTE format('ALTER TABLE vendor_orders DROP CONSTRAINT %I', c);
END $$;
ALTER TABLE vendor_orders ADD CONSTRAINT vendor_orders_earning_check CHECK (subtotal = commission + commission_gst + vendor_earning);

-- Running totals of what was refunded after delivery. The net_ columns are what every sales figure adds up.
ALTER TABLE vendor_orders ADD COLUMN refunded_subtotal INTEGER NOT NULL DEFAULT 0, ADD COLUMN refunded_delivery INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN refunded_commission INTEGER NOT NULL DEFAULT 0, ADD COLUMN refunded_commission_gst INTEGER NOT NULL DEFAULT 0;
UPDATE vendor_orders SET refunded_subtotal=subtotal, refunded_delivery=delivery_share, refunded_commission=commission WHERE status='refunded';
ALTER TABLE vendor_orders ADD COLUMN net_sales INTEGER GENERATED ALWAYS AS (subtotal - refunded_subtotal) STORED,
  ADD COLUMN net_commission INTEGER GENERATED ALWAYS AS (commission - refunded_commission) STORED,
  ADD COLUMN net_earning INTEGER GENERATED ALWAYS AS (vendor_earning - refunded_subtotal + refunded_commission + refunded_commission_gst) STORED;
ALTER TABLE order_items ADD COLUMN refunded_qty INTEGER NOT NULL DEFAULT 0, ADD CONSTRAINT order_items_refunded_check CHECK (refunded_qty BETWEEN 0 AND qty);
UPDATE order_items i SET refunded_qty=qty FROM vendor_orders vo WHERE vo.id=i.vendor_order_id AND vo.status='refunded';

-- One order can now be refunded in several steps.
ALTER TABLE refunds DROP CONSTRAINT refunds_vendor_order_id_key;
ALTER TABLE refunds ADD COLUMN detail TEXT NOT NULL DEFAULT '';
CREATE INDEX refunds_vo_idx ON refunds (vendor_order_id);
ALTER TABLE vendor_ledger ADD COLUMN refund_id INTEGER REFERENCES refunds(id);
ALTER TABLE vendor_ledger DROP CONSTRAINT vendor_ledger_vendor_order_id_type_key;
CREATE UNIQUE INDEX vendor_ledger_once ON vendor_ledger (vendor_order_id, type, coalesce(refund_id, 0));
ALTER TABLE vendor_ledger DROP CONSTRAINT vendor_ledger_type_check;
ALTER TABLE vendor_ledger ADD CONSTRAINT vendor_ledger_type_check CHECK (type IN
  ('sale','commission','commission_gst','tcs','cod_cash_held','sale_reversal','commission_reversal','commission_gst_reversal','tcs_reversal','payout','settlement'));
ALTER TABLE platform_ledger ADD COLUMN refund_id INTEGER REFERENCES refunds(id);
ALTER TABLE platform_ledger DROP CONSTRAINT platform_ledger_vendor_order_id_type_key;
CREATE UNIQUE INDEX platform_ledger_once ON platform_ledger (vendor_order_id, type, coalesce(refund_id, 0));

-- Bills now also cover a month of commission: those have a vendor and a period ('2026-12') in place of an order.
ALTER TABLE invoices ADD COLUMN refund_id INTEGER REFERENCES refunds(id), ADD COLUMN vendor_id INTEGER REFERENCES vendors(id), ADD COLUMN period TEXT;
ALTER TABLE invoices ALTER COLUMN vendor_order_id DROP NOT NULL;
ALTER TABLE invoices DROP CONSTRAINT invoices_vendor_order_id_seller_kind_key;
ALTER TABLE invoices ADD CONSTRAINT invoices_subject_check CHECK (num_nonnulls(vendor_order_id, vendor_id) = 1 AND (vendor_id IS NULL) = (period IS NULL));
CREATE UNIQUE INDEX invoices_order_once ON invoices (vendor_order_id, seller, kind, coalesce(refund_id, 0)) WHERE vendor_order_id IS NOT NULL;
CREATE UNIQUE INDEX invoices_period_once ON invoices (vendor_id, period, kind) WHERE vendor_id IS NOT NULL;
CREATE INDEX invoices_issued_idx ON invoices (issued_at);
ALTER TABLE invoice_links ADD COLUMN report JSONB; -- a CSV instead of bills

-- One row per delivered order of another seller, and a negative one per refund. This is what GSTR-8 adds up.
CREATE TABLE tcs_entries (
  id SERIAL PRIMARY KEY,
  vendor_order_id INTEGER NOT NULL REFERENCES vendor_orders(id),
  refund_id INTEGER REFERENCES refunds(id),
  vendor_id INTEGER NOT NULL REFERENCES vendors(id),
  seller_no TEXT NOT NULL,       -- GSTIN, or enrolment number
  registered BOOLEAN NOT NULL,   -- no tax is collected from unregistered sellers, but their sales are reported
  place TEXT NOT NULL,           -- state code of the place of supply
  value INTEGER NOT NULL,        -- taxable value; full value for unregistered sellers
  cgst INTEGER NOT NULL, sgst INTEGER NOT NULL, igst INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX tcs_entries_once ON tcs_entries (vendor_order_id, coalesce(refund_id, 0));

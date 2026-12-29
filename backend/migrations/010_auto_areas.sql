-- A pincode opens by itself when a shop is near enough. Rows in delivery_areas are now exceptions: other prices, or (not active) switched off.
ALTER TABLE settings ADD COLUMN auto_areas BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN auto_delivery_fee INTEGER NOT NULL DEFAULT 2500 CHECK (auto_delivery_fee >= 0),
  ADD COLUMN auto_free_above INTEGER CHECK (auto_free_above >= 0),
  ADD COLUMN auto_min_order INTEGER NOT NULL DEFAULT 0 CHECK (auto_min_order >= 0),
  ADD COLUMN auto_eta_minutes INTEGER NOT NULL DEFAULT 45 CHECK (auto_eta_minutes BETWEEN 1 AND 1440),
  ADD COLUMN own_radius_km INTEGER DEFAULT 50 CHECK (own_radius_km BETWEEN 1 AND 5000); -- your own store, in areas that opened by themselves. NULL = no limit

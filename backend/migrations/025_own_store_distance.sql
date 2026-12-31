-- Your own store now delivers by distance like every other shop, also in the areas you added yourself. It starts with the same limit as they have.
ALTER TABLE settings ALTER COLUMN own_radius_km SET DEFAULT 10;
UPDATE settings SET own_radius_km = max_radius_km;

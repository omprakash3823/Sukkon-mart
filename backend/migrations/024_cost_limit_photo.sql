-- What the shop pays for a product, how many one customer may buy in a day, and where a photo from an Excel file came from.
ALTER TABLE products
  ADD COLUMN cost_price INTEGER CHECK (cost_price >= 0),                       -- NULL = not filled in. Only for the shop, never shown to customers
  ADD COLUMN max_per_customer INTEGER CHECK (max_per_customer BETWEEN 1 AND 50), -- a day; NULL = no limit
  ADD COLUMN photo_source TEXT;                                                 -- so that the same file does not fetch the same photo again
-- Frozen at the sale, like the price.
ALTER TABLE order_items ADD COLUMN cost_price INTEGER CHECK (cost_price >= 0);

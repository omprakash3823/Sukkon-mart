-- The part of line1 that came from the pin on the map, so that the app can show it in its own field. line1 stays the whole text.
ALTER TABLE addresses ADD COLUMN area TEXT NOT NULL DEFAULT '';

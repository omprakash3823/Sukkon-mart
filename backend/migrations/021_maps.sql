-- Google Maps: the road and the time to the customer. The key stays on the server.
CREATE TABLE maps_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  api_key TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

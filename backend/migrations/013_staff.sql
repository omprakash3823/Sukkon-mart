-- One login per person, each with only what the work needs, and a record of who changed what.
ALTER TABLE admins ADD COLUMN name TEXT NOT NULL DEFAULT '',
  ADD COLUMN role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner','orders','accounts')),
  ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT false, -- someone else chose the password
  ADD COLUMN last_login_at TIMESTAMPTZ;
ALTER TABLE admins ALTER COLUMN role DROP DEFAULT; -- logins from before are owners; new ones must say what they are
CREATE UNIQUE INDEX admins_username_lower ON admins (lower(username));

CREATE TABLE admin_log (
  id SERIAL PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins(id),
  action TEXT NOT NULL,             -- "POST /vendor-orders/:id/cancel"
  target TEXT NOT NULL DEFAULT '',  -- as it was called at that moment: an order number, a shop, ...
  detail JSONB NOT NULL DEFAULT '{}', -- what was sent, or for edits what changed: {"price": [old, new]}. Never passwords or keys
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX admin_log_admin_idx ON admin_log (admin_id, id DESC);
-- Nobody, including the server, rewrites history.
CREATE FUNCTION admin_log_fixed() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'admin_log cannot be changed'; END $$;
CREATE TRIGGER admin_log_fixed BEFORE UPDATE OR DELETE ON admin_log FOR EACH ROW EXECUTE FUNCTION admin_log_fixed();

-- When the saved settings last passed a connection check. NULL = never, or the last check failed.
ALTER TABLE mail_settings ADD COLUMN connected_at TIMESTAMPTZ;

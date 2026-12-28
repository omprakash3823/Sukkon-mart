-- Outgoing email, set up in the admin panel. No row = use the server's environment settings.
-- Kept apart from "settings" so the password can never slip into another API answer.
CREATE TABLE mail_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  provider TEXT NOT NULL CHECK (provider IN ('brevo','gmail','smtp')),
  from_email TEXT NOT NULL,
  smtp_host TEXT NOT NULL DEFAULT '',
  smtp_port INTEGER NOT NULL DEFAULT 587 CHECK (smtp_port BETWEEN 1 AND 65535),
  smtp_user TEXT NOT NULL DEFAULT '',
  secret TEXT NOT NULL, -- SMTP password or API key
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

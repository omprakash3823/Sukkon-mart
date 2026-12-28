-- Login changes from mobile + shared PIN to mobile/email + password, with codes sent by email.
ALTER TABLE users ADD COLUMN password_hash TEXT;            -- NULL until the person sets one
ALTER TABLE users ADD COLUMN email_verified_at TIMESTAMPTZ; -- older profile emails were never checked, so they stay NULL
CREATE UNIQUE INDEX users_email_login ON users (lower(email)) WHERE email_verified_at IS NOT NULL;

DROP TABLE otp_codes;
CREATE TABLE email_codes (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('signup','reset')),
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX email_codes_idx ON email_codes (email, purpose, id DESC);

-- Old logins may have come from the shared test PIN, which could open any account.
DELETE FROM sessions WHERE user_id IS NOT NULL;

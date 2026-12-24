-- Uploaded photos live in the database, so the server needs no permanent disk (free hosts wipe theirs on every restart).
CREATE TABLE files (
  name       TEXT PRIMARY KEY,
  is_public  BOOLEAN NOT NULL,
  data       BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

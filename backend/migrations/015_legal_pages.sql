-- What only the owner can decide or know. Empty means: shown as a blank on the public pages.
ALTER TABLE settings
  ADD COLUMN support_email TEXT NOT NULL DEFAULT '',
  ADD COLUMN grievance_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN grievance_role TEXT NOT NULL DEFAULT '',
  ADD COLUMN grievance_phone TEXT NOT NULL DEFAULT '',
  ADD COLUMN grievance_email TEXT NOT NULL DEFAULT '',
  ADD COLUMN report_problem_hours INTEGER CHECK (report_problem_hours BETWEEN 1 AND 720),
  ADD COLUMN refund_days INTEGER CHECK (refund_days BETWEEN 1 AND 30),
  ADD COLUMN courts_city TEXT NOT NULL DEFAULT '',
  ADD COLUMN legal_changed_at TIMESTAMPTZ;

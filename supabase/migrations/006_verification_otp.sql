ALTER TABLE account_email_links
  ADD COLUMN IF NOT EXISTS failed_attempts smallint NOT NULL DEFAULT 0
    CHECK (failed_attempts BETWEEN 0 AND 5);

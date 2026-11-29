ALTER TABLE registration_requests
  ADD COLUMN IF NOT EXISTS application_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS application jsonb,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
  ADD CONSTRAINT registration_application_complete CHECK (
    (application IS NULL AND submitted_at IS NULL) OR
    (application IS NOT NULL AND jsonb_typeof(application) = 'object' AND submitted_at IS NOT NULL)
  );

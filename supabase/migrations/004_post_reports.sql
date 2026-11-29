CREATE TABLE IF NOT EXISTS post_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('harassment','spam','privacy','other')),
  details text CHECK (char_length(details) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolution text CHECK (resolution IN ('dismissed','hidden')),
  resolved_by uuid REFERENCES users(id),
  resolved_at timestamptz,
  UNIQUE (post_id, reporter_id),
  CHECK ((resolution IS NULL AND resolved_by IS NULL AND resolved_at IS NULL)
      OR (resolution IS NOT NULL AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_post_reports_open ON post_reports (created_at, id) WHERE resolution IS NULL;

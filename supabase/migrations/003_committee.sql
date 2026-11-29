CREATE TABLE IF NOT EXISTS executive_committee (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  members jsonb NOT NULL CHECK (jsonb_typeof(members) = 'array'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

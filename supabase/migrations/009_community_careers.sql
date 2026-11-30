ALTER TABLE member_profiles ADD COLUMN IF NOT EXISTS professional_details jsonb NOT NULL DEFAULT '{}';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'update'
  CHECK (category IN ('update','achievement','promotion','life_event'));
ALTER TABLE job_postings
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS employment_type text CHECK (employment_type IN ('full_time','part_time','contract','internship')),
  ADD COLUMN IF NOT EXISTS work_mode text CHECK (work_mode IN ('onsite','hybrid','remote')),
  ADD COLUMN IF NOT EXISTS easy_apply boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS message_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_low uuid NOT NULL REFERENCES users(id),
  user_high uuid NOT NULL REFERENCES users(id),
  initiated_by uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('direct','application')),
  state text NOT NULL CHECK (state IN ('pending','accepted','declined')),
  read_low bigint NOT NULL DEFAULT 0,
  read_high bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (user_low < user_high AND initiated_by IN (user_low,user_high))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_message_direct_pair ON message_threads (user_low,user_high) WHERE kind='direct';
CREATE INDEX IF NOT EXISTS idx_message_low_inbox ON message_threads (user_low, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_message_high_inbox ON message_threads (user_high, updated_at DESC);

CREATE TABLE IF NOT EXISTS thread_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  thread_id uuid NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES users(id),
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_thread_messages_order ON thread_messages (thread_id,id DESC);

CREATE TABLE IF NOT EXISTS member_blocks (
  blocker_id uuid NOT NULL REFERENCES users(id),
  blocked_id uuid NOT NULL REFERENCES users(id),
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (blocker_id,blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE TABLE IF NOT EXISTS message_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id bigint NOT NULL REFERENCES thread_messages(id),
  reporter_id uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  UNIQUE (message_id,reporter_id)
);

CREATE TABLE IF NOT EXISTS job_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES job_postings(id),
  applicant_id uuid NOT NULL REFERENCES users(id),
  thread_id uuid NOT NULL UNIQUE REFERENCES message_threads(id),
  profile_snapshot jsonb NOT NULL,
  cover_letter text NOT NULL CHECK (char_length(cover_letter) BETWEEN 1 AND 5000),
  cv bytea NOT NULL CHECK (octet_length(cv) BETWEEN 10 AND 2097152),
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','reviewing','shortlisted','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id,applicant_id)
);
CREATE INDEX IF NOT EXISTS idx_job_applications_applicant ON job_applications (applicant_id,created_at DESC);

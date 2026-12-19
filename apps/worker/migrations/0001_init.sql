-- 0001_init: core schema for the Reel automation app.
-- All timestamps are timestamptz (stored as UTC). Enums are text + CHECK for easy migration.

CREATE TABLE users (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id_hash       text PRIMARY KEY,               -- sha256 of the cookie value; raw id never stored
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token    text NOT NULL,
  expires_at    timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  ip            text,
  user_agent    text
);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

CREATE TABLE oauth_states (
  state            text PRIMARY KEY,
  session_id_hash  text NOT NULL REFERENCES sessions(id_hash) ON DELETE CASCADE,
  expires_at       timestamptz NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE instagram_accounts (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  instagram_user_id       text NOT NULL UNIQUE,
  username                text NOT NULL,
  account_type            text,
  profile_picture_url     text,
  encrypted_access_token  text,
  token_expires_at        timestamptz,
  token_refreshed_at      timestamptz,
  connection_status       text NOT NULL DEFAULT 'CONNECTED'
                          CHECK (connection_status IN ('CONNECTED','INVALID','DISCONNECTED')),
  last_error              text,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX instagram_accounts_one_connected
  ON instagram_accounts (user_id) WHERE connection_status IN ('CONNECTED','INVALID');

CREATE TABLE videos (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename              text NOT NULL,
  title                 text NOT NULL,
  caption               text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 2200),
  r2_object_key         text NOT NULL UNIQUE,
  thumbnail_object_key  text,
  public_video_url      text,
  thumbnail_url         text,
  file_size             bigint NOT NULL CHECK (file_size > 0),
  duration_ms           integer,
  width                 integer,
  height                integer,
  content_type          text NOT NULL,
  upload_status         text NOT NULL DEFAULT 'PENDING'
                        CHECK (upload_status IN ('PENDING','UPLOADED','FAILED')),
  multipart_upload_id   text,
  spec_warnings         jsonb NOT NULL DEFAULT '[]'::jsonb,
  r2_deleted_at         timestamptz,      -- object removed from R2 (e.g. delete-after-publish); row kept for history
  deleted_at            timestamptz,      -- soft delete: hidden from library
  is_sample             boolean NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX videos_created_idx ON videos (created_at) WHERE deleted_at IS NULL;
CREATE INDEX videos_filename_idx ON videos (lower(filename)) WHERE deleted_at IS NULL;
CREATE INDEX videos_status_idx ON videos (upload_status) WHERE deleted_at IS NULL;

CREATE TABLE scheduled_posts (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_id              uuid NOT NULL REFERENCES videos(id) ON DELETE RESTRICT,
  instagram_account_id  uuid REFERENCES instagram_accounts(id) ON DELETE SET NULL,
  scheduled_at_utc      timestamptz NOT NULL,
  timezone              text NOT NULL,
  caption               text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 2200),
  share_to_feed         boolean NOT NULL DEFAULT true,
  status                text NOT NULL DEFAULT 'DRAFT'
                        CHECK (status IN ('DRAFT','SCHEDULED','PAUSED','PROCESSING','PUBLISHED','FAILED','CANCELLED')),
  publish_stage         text CHECK (publish_stage IN ('CLAIMED','CONTAINER_CREATED','PUBLISH_REQUESTED')),
  failure_kind          text CHECK (failure_kind IN ('TRANSIENT_EXHAUSTED','PERMANENT','AMBIGUOUS','AUTH')),
  attempt_id            uuid,
  attempts              integer NOT NULL DEFAULT 0,
  transient_failures    integer NOT NULL DEFAULT 0,
  last_attempt_at       timestamptz,
  next_check_at         timestamptz,      -- earliest time the scheduler may act on this row again
  ig_container_id       text,
  container_created_at  timestamptz,
  instagram_media_id    text,
  instagram_permalink   text,
  published_at          timestamptz,
  error_code            text,
  error_message         text,
  lock_expires_at       timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT published_has_media CHECK (status <> 'PUBLISHED' OR published_at IS NOT NULL),
  CONSTRAINT processing_has_lock CHECK (status <> 'PROCESSING' OR (attempt_id IS NOT NULL AND lock_expires_at IS NOT NULL AND publish_stage IS NOT NULL))
);
-- One active schedule per video (prevents accidental duplicate scheduling).
CREATE UNIQUE INDEX scheduled_posts_one_active
  ON scheduled_posts (video_id) WHERE status IN ('DRAFT','SCHEDULED','PAUSED','PROCESSING');
-- A video is published at most once.
CREATE UNIQUE INDEX scheduled_posts_one_published
  ON scheduled_posts (video_id) WHERE status = 'PUBLISHED';
CREATE UNIQUE INDEX scheduled_posts_media_id
  ON scheduled_posts (instagram_media_id) WHERE instagram_media_id IS NOT NULL;
CREATE INDEX scheduled_posts_due_idx ON scheduled_posts (status, scheduled_at_utc);
CREATE INDEX scheduled_posts_inflight_idx ON scheduled_posts (status, next_check_at);

CREATE TABLE publishing_logs (
  id                 bigserial PRIMARY KEY,
  scheduled_post_id  uuid REFERENCES scheduled_posts(id) ON DELETE CASCADE,
  video_id           uuid REFERENCES videos(id) ON DELETE CASCADE,
  attempt_id         uuid,
  event_type         text NOT NULL,
  from_status        text,
  to_status          text,
  actor              text NOT NULL DEFAULT 'scheduler' CHECK (actor IN ('user','scheduler')),
  message            text NOT NULL DEFAULT '',
  metadata           jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX publishing_logs_post_idx ON publishing_logs (scheduled_post_id, created_at);
CREATE INDEX publishing_logs_created_idx ON publishing_logs (created_at);

CREATE TABLE scheduler_runs (
  id             bigserial PRIMARY KEY,
  started_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz,
  outcome        text,
  claimed        integer NOT NULL DEFAULT 0,
  advanced       integer NOT NULL DEFAULT 0,
  published      integer NOT NULL DEFAULT 0,
  failed         integer NOT NULL DEFAULT 0,
  error_message  text
);
CREATE INDEX scheduler_runs_started_idx ON scheduler_runs (started_at DESC);

CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type        text NOT NULL CHECK (type IN ('PUBLISHED','FAILED','AUTH_EXPIRED','STORAGE_LOW','SCHEDULER_STALLED')),
  title       text NOT NULL,
  body        text NOT NULL DEFAULT '',
  link        text,
  read_at     timestamptz,
  dedupe_key  text UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_created_idx ON notifications (created_at DESC);

CREATE TABLE application_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rate_limits (
  key           text PRIMARY KEY,
  count         integer NOT NULL,
  window_start  timestamptz NOT NULL
);

INSERT INTO application_settings (key, value) VALUES
  ('publishing_enabled',    'false'),
  ('default_timezone',      '"Asia/Kolkata"'),
  ('default_post_time',     '"20:00"'),
  ('default_interval_days', '1'),
  ('caption_mode',          '"per_video"'),
  ('caption_template',      '""'),
  ('share_to_feed_default', 'true'),
  ('storage_limit_bytes',   '10737418240'),
  ('storage_warn_ratio',    '0.8'),
  ('delete_after_publish',  'false')
ON CONFLICT (key) DO NOTHING;

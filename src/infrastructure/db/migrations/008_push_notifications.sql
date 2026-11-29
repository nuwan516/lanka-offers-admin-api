-- Migration 008: Push notifications + anonymous device tokens (privacy-first).
-- No user accounts. Targeting via FCM topics stored on device_tokens.
-- Do not apply to production Neon without explicit approval.

CREATE TABLE IF NOT EXISTS push_notifications (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title            TEXT NOT NULL,
  body             TEXT NOT NULL,
  image_url        TEXT,
  deep_link        TEXT,
  audience_type    TEXT NOT NULL DEFAULT 'all',
  audience_values  TEXT[] NOT NULL DEFAULT '{}',
  status           TEXT NOT NULL DEFAULT 'draft',
  scheduled_at     TIMESTAMPTZ,
  sent_at          TIMESTAMPTZ,
  fcm_message_id   TEXT,
  error_message    TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT push_notifications_audience_type_check CHECK (
    audience_type IN ('all', 'banks', 'categories')
  ),
  CONSTRAINT push_notifications_status_check CHECK (
    status IN ('draft', 'scheduled', 'sending', 'sent', 'failed', 'cancelled')
  ),
  CONSTRAINT push_notifications_audience_values_check CHECK (
    (audience_type = 'all' AND cardinality(audience_values) = 0)
    OR (audience_type <> 'all' AND cardinality(audience_values) > 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_push_notifications_status_scheduled
  ON push_notifications (status, scheduled_at ASC)
  WHERE status = 'scheduled';

CREATE INDEX IF NOT EXISTS idx_push_notifications_sent
  ON push_notifications (sent_at DESC NULLS LAST)
  WHERE status = 'sent';

CREATE TABLE IF NOT EXISTS device_tokens (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fcm_token     TEXT NOT NULL,
  platform      TEXT NOT NULL,
  topics        TEXT[] NOT NULL DEFAULT ARRAY['audience_all']::TEXT[],
  locale        TEXT,
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT device_tokens_fcm_token_unique UNIQUE (fcm_token),
  CONSTRAINT device_tokens_platform_check CHECK (
    platform IN ('web', 'android', 'ios')
  ),
  CONSTRAINT device_tokens_topics_check CHECK (cardinality(topics) > 0)
);

CREATE INDEX IF NOT EXISTS idx_device_tokens_topics
  ON device_tokens USING GIN (topics);

CREATE INDEX IF NOT EXISTS idx_device_tokens_last_seen
  ON device_tokens (last_seen_at DESC);

CREATE TABLE IF NOT EXISTS notification_reads (
  device_token_id   UUID NOT NULL REFERENCES device_tokens (id) ON DELETE CASCADE,
  notification_id   UUID NOT NULL REFERENCES push_notifications (id) ON DELETE CASCADE,
  read_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (device_token_id, notification_id)
);

CREATE INDEX IF NOT EXISTS idx_notification_reads_notification
  ON notification_reads (notification_id);

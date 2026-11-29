-- Migration 007: Consumer engagement config (banners + submit-offer prompt).
-- Stage 1 defaults: banners empty/inactive; submit prompt disabled with a high threshold.
-- Do not invent image hosting — banners store image_url only.

CREATE TABLE IF NOT EXISTS consumer_banners (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title            TEXT NOT NULL,
  subtitle         TEXT,
  image_url        TEXT,
  cta_text         TEXT,
  cta_url          TEXT,
  placement        TEXT NOT NULL,
  active_from      TIMESTAMPTZ,
  active_to        TIMESTAMPTZ,
  priority         INTEGER NOT NULL DEFAULT 100,
  is_active        BOOLEAN NOT NULL DEFAULT FALSE,
  target_audience  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT consumer_banners_placement_check CHECK (
    placement IN (
      'homepage-hero',
      'top-bar',
      'mobile-drawer',
      'offers-list',
      'offer-detail'
    )
  ),
  CONSTRAINT consumer_banners_priority_check CHECK (priority >= 0),
  CONSTRAINT consumer_banners_window_check CHECK (
    active_from IS NULL OR active_to IS NULL OR active_from <= active_to
  )
);

CREATE INDEX IF NOT EXISTS idx_consumer_banners_public
  ON consumer_banners (placement, is_active, priority ASC)
  WHERE is_active = TRUE;

-- Singleton traction prompt config (id = 'default').
CREATE TABLE IF NOT EXISTS submit_offer_prompt_config (
  id                      TEXT PRIMARY KEY DEFAULT 'default',
  enabled                 BOOLEAN NOT NULL DEFAULT FALSE,
  threshold               INTEGER NOT NULL DEFAULT 100000,
  threshold_metric        TEXT NOT NULL DEFAULT 'published_offer_count',
  manual_traction_score   INTEGER NOT NULL DEFAULT 0,
  title                   TEXT NOT NULL DEFAULT 'Promote your offer with us',
  body                    TEXT NOT NULL DEFAULT 'Reach shoppers looking for deals across Sri Lanka. Tell us about your promotion and we will help you get listed.',
  cta_text                TEXT NOT NULL DEFAULT 'Submit your offer',
  cta_url                 TEXT NOT NULL DEFAULT '',
  cooldown_days           INTEGER,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT submit_offer_prompt_config_id_check CHECK (id = 'default'),
  CONSTRAINT submit_offer_prompt_threshold_check CHECK (threshold >= 0),
  CONSTRAINT submit_offer_prompt_score_check CHECK (manual_traction_score >= 0),
  CONSTRAINT submit_offer_prompt_metric_check CHECK (
    threshold_metric IN ('published_offer_count', 'manual_traction_score')
  ),
  CONSTRAINT submit_offer_prompt_cooldown_check CHECK (
    cooldown_days IS NULL OR cooldown_days >= 0
  )
);

INSERT INTO submit_offer_prompt_config (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

-- Lanka Offers — Neon Postgres Schema
-- Run via: ts-node -r tsconfig-paths/register src/infrastructure/db/migrate.ts

CREATE TABLE IF NOT EXISTS scrape_runs (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  bank          TEXT        NOT NULL,
  mode          TEXT        NOT NULL DEFAULT 'full',
  status        TEXT        NOT NULL DEFAULT 'running',  -- running | completed | failed
  triggered_by  TEXT        NOT NULL DEFAULT 'cli',
  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at   TIMESTAMPTZ,
  offers_found  INTEGER     DEFAULT 0,
  offers_new    INTEGER     DEFAULT 0,
  offers_changed INTEGER    DEFAULT 0,
  offers_unchanged INTEGER  DEFAULT 0,
  errors        INTEGER     DEFAULT 0,
  error_message TEXT
);

ALTER TABLE scrape_runs ADD COLUMN IF NOT EXISTS failure_classification TEXT;
ALTER TABLE scrape_runs ADD COLUMN IF NOT EXISTS job_id TEXT;
ALTER TABLE scrape_runs ADD COLUMN IF NOT EXISTS lease_generation BIGINT;
CREATE INDEX IF NOT EXISTS idx_scrape_runs_job_fencing ON scrape_runs (bank, job_id, lease_generation);

CREATE TABLE IF NOT EXISTS offers (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  unique_id        TEXT        NOT NULL,
  bank             TEXT        NOT NULL,
  source_url       TEXT,
  title            TEXT        NOT NULL,
  category         TEXT,
  card_type        TEXT,
  merchant_name    TEXT,
  merchant_location TEXT,
  discount_percentage TEXT,
  valid_from       DATE,
  valid_to         DATE,
  card_eligibility JSONB       DEFAULT '{}',
  geo_locations    JSONB       DEFAULT '[]',
  raw_offer        JSONB       NOT NULL,
  content_hash     TEXT,
  llm_score        INTEGER,
  llm_valid        BOOLEAN,
  rule_passed      BOOLEAN     DEFAULT TRUE,
  rule_errors      JSONB       DEFAULT '[]',
  rule_warnings    JSONB       DEFAULT '[]',
  scrape_run_id    UUID        REFERENCES scrape_runs(id) ON DELETE SET NULL,
  db_status        TEXT        NOT NULL DEFAULT 'DISCOVERED',  -- lifecycle status, see offer_lifecycle.ts
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS offers_unique_id_idx ON offers (unique_id);
CREATE INDEX IF NOT EXISTS offers_bank_idx ON offers (bank);
CREATE INDEX IF NOT EXISTS offers_status_idx ON offers (db_status);
CREATE INDEX IF NOT EXISTS offers_valid_to_idx ON offers (valid_to);

-- ── Zero-cost control layer: LLM validation fingerprint ─────────────────────
-- Lets a later scrape decide whether an existing LLM validation can be
-- reused instead of calling the LLM again (see getLlmFingerprints()).
ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_validated_content_hash TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_prompt_version         TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_validator_version      TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_provider               TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_model                  TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_status                 TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_validated_at           TIMESTAMPTZ;

-- ── Zero-cost control layer: geo persistence ─────────────────────────────────
ALTER TABLE offers ADD COLUMN IF NOT EXISTS geo_status    TEXT DEFAULT 'unresolved';
ALTER TABLE offers ADD COLUMN IF NOT EXISTS geo_cache_key TEXT;

-- ── Staging / review / sync workflow ──────────────────────────────────────────
-- `db_status` is reused (extended) as the operational lifecycle status,
-- rather than adding a second overlapping status column. `change_status` is
-- a distinct, orthogonal per-scrape classification (NEW/CHANGED/etc).
ALTER TABLE offers ADD COLUMN IF NOT EXISTS change_status  TEXT NOT NULL DEFAULT 'NEW';
ALTER TABLE offers ADD COLUMN IF NOT EXISTS manual_override JSONB NOT NULL DEFAULT '{}';
-- A newer scraped candidate for an already-PUBLISHED offer is staged here
-- instead of overwriting the live published columns (Step 10).
ALTER TABLE offers ADD COLUMN IF NOT EXISTS pending_candidate        JSONB;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS pending_lifecycle_status TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS pending_change_status    TEXT;
-- Preserves the offer's NEW/CHANGED classification from the moment it was
-- flagged as a possible duplicate, so a NOT_DUPLICATE decision can restore
-- it instead of assuming NEW (Phase-1 readiness fix).
ALTER TABLE offers ADD COLUMN IF NOT EXISTS pre_duplicate_change_status TEXT;
-- Rule/LLM outcome for the *pending* candidate — kept apart from the main
-- rule_passed/llm_score columns so those keep describing the currently
-- published content, not an unreviewed candidate awaiting approval.
ALTER TABLE offers ADD COLUMN IF NOT EXISTS pending_validation       JSONB;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS approved_at  TIMESTAMPTZ;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS rejected_at  TIMESTAMPTZ;

-- Published image metadata. Candidate image metadata remains inside
-- pending_candidate until the candidate is approved and synchronized.
ALTER TABLE offers ADD COLUMN IF NOT EXISTS image_source_url   TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS image_storage_key  TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS image_content_hash TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS image_mime_type    TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS image_size_bytes   INTEGER;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS image_url          TEXT;
CREATE INDEX IF NOT EXISTS offers_image_content_key_idx
  ON offers (image_content_hash) WHERE image_content_hash IS NOT NULL;

-- Pre-existing rows predate this workflow — they were already live, so
-- preserve current Flutter-visible behavior by treating them as published.
UPDATE offers SET db_status = 'PUBLISHED' WHERE db_status = 'active';
UPDATE offers SET db_status = 'DISABLED' WHERE db_status = 'disabled';
UPDATE offers SET db_status = 'EXPIRED'  WHERE db_status = 'expired';

CREATE INDEX IF NOT EXISTS offers_db_status_lifecycle_idx ON offers (db_status);

CREATE TABLE IF NOT EXISTS offer_review_history (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id     UUID        REFERENCES offers(id) ON DELETE CASCADE,
  action       TEXT        NOT NULL,
  from_status  TEXT,
  to_status    TEXT,
  changes_json JSONB       DEFAULT '{}',
  reason       TEXT,
  actor        TEXT        DEFAULT 'admin',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS orh_offer_idx ON offer_review_history (offer_id);

CREATE TABLE IF NOT EXISTS offer_sync_runs (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at     TIMESTAMPTZ,
  status          TEXT        NOT NULL DEFAULT 'running',  -- running | completed | failed
  approved_count  INTEGER     DEFAULT 0,
  published_count INTEGER     DEFAULT 0,
  updated_count   INTEGER     DEFAULT 0,
  unchanged_count INTEGER     DEFAULT 0,
  failed_count    INTEGER     DEFAULT 0,
  triggered_by    TEXT        DEFAULT 'admin'
);

CREATE TABLE IF NOT EXISTS validation_reports (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id      UUID        REFERENCES offers(id) ON DELETE CASCADE,
  unique_id     TEXT        NOT NULL,
  scrape_run_id UUID        REFERENCES scrape_runs(id) ON DELETE SET NULL,
  passed        BOOLEAN     NOT NULL,
  rule_errors   JSONB       DEFAULT '[]',
  rule_warnings JSONB       DEFAULT '[]',
  llm_score     INTEGER,
  llm_valid     BOOLEAN,
  llm_provider  TEXT,
  llm_model     TEXT,
  llm_reasoning TEXT,
  llm_issues    JSONB       DEFAULT '[]',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS validation_offer_idx ON validation_reports (offer_id);
CREATE INDEX IF NOT EXISTS validation_run_idx ON validation_reports (scrape_run_id);

CREATE TABLE IF NOT EXISTS rule_configs (
  id         TEXT PRIMARY KEY,
  enabled    BOOLEAN NOT NULL DEFAULT true,
  severity   TEXT    NOT NULL DEFAULT 'error',
  notes      TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS parser_golden_cases (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bank            TEXT NOT NULL,
  offer_id        UUID REFERENCES offers(id) ON DELETE SET NULL,
  offer_unique_id TEXT,
  offer_title     TEXT,
  field           TEXT NOT NULL,
  expected_value  TEXT NOT NULL,
  raw_snippet     TEXT,
  notes           TEXT,
  enabled         BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS pgc_bank_field_idx ON parser_golden_cases (bank, field);
CREATE INDEX IF NOT EXISTS pgc_offer_idx ON parser_golden_cases (offer_id);

-- ── Zero-cost control layer: external API usage tracking ────────────────────
-- Minimal per-provider/service/month request counter — no billing math,
-- just enough for CostGuard to compare against a configured limit.
CREATE TABLE IF NOT EXISTS external_api_usage (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  provider         TEXT        NOT NULL,          -- gemini | deepseek | google
  service          TEXT        NOT NULL,          -- gemini_llm | deepseek_llm | google_geocoding | google_places
  period_key       TEXT        NOT NULL,           -- 'YYYY-MM'
  request_count    INTEGER     NOT NULL DEFAULT 0,
  estimated_units  INTEGER     NOT NULL DEFAULT 0, -- e.g. tokens, if the provider reports them
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS external_api_usage_key_idx
  ON external_api_usage (provider, service, period_key);

-- ── Zero-cost control layer: persistent geo cache ────────────────────────────
-- Third tier below in-process memory and the local `.geo-cache/` file cache.
CREATE TABLE IF NOT EXISTS geo_cache (
  cache_key         TEXT        PRIMARY KEY,
  query_normalized  TEXT        NOT NULL,
  provider          TEXT        NOT NULL,          -- geocoding_api | places_text_search
  result_json       JSONB       NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_verified_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at        TIMESTAMPTZ                     -- NULL = never expires (direct geocodes)
);

CREATE INDEX IF NOT EXISTS geo_cache_expires_idx ON geo_cache (expires_at);

-- ── Duplicate detection candidates ────────────────────────────────────────────
-- offer_id is always the flagged/newer copy under review; candidate_offer_id
-- is the pre-existing match it collided with. The app always inserts with
-- offer_id/candidate_offer_id sorted (min id, max id) so a pair is stored
-- once regardless of comparison order.
CREATE TABLE IF NOT EXISTS offer_duplicate_candidates (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id           UUID        NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  candidate_offer_id UUID        NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  score              INTEGER     NOT NULL,
  classification     TEXT        NOT NULL,   -- EXACT_DUPLICATE | LIKELY_DUPLICATE | CROSS_BANK_SIMILAR | NOT_DUPLICATE
  reasons            JSONB       NOT NULL DEFAULT '[]',
  status             TEXT        NOT NULL DEFAULT 'PENDING', -- PENDING | CONFIRMED_DUPLICATE | NOT_DUPLICATE | IGNORED
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at        TIMESTAMPTZ,
  reviewed_by        TEXT,
  CHECK (offer_id <> candidate_offer_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS odc_pair_idx ON offer_duplicate_candidates (offer_id, candidate_offer_id);
CREATE INDEX IF NOT EXISTS odc_offer_idx ON offer_duplicate_candidates (offer_id);
CREATE INDEX IF NOT EXISTS odc_candidate_idx ON offer_duplicate_candidates (candidate_offer_id);
CREATE INDEX IF NOT EXISTS odc_status_idx ON offer_duplicate_candidates (status);

-- ── Phase 5: Merchant Intelligence & Location Scope ─────────────────────────
ALTER TABLE offers ADD COLUMN IF NOT EXISTS canonical_merchant TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS location_scope    TEXT DEFAULT 'UNRESOLVED';

CREATE INDEX IF NOT EXISTS offers_canonical_merchant_idx ON offers (canonical_merchant);
CREATE INDEX IF NOT EXISTS offers_location_scope_idx ON offers (location_scope);

-- ── Generalized Bank-Specific Offer Attributes ─────────────────────────────
ALTER TABLE offers ADD COLUMN IF NOT EXISTS description       TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS terms             TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS min_spend         NUMERIC;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS max_discount      NUMERIC;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS max_bill_value    NUMERIC;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS installment_plans JSONB DEFAULT '[]';
ALTER TABLE offers ADD COLUMN IF NOT EXISTS recurrence        JSONB DEFAULT '{}';
ALTER TABLE offers ADD COLUMN IF NOT EXISTS booking_required  BOOLEAN DEFAULT FALSE;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS booking_phone     TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS pdf_terms_url     TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS image_url         TEXT;

-- ── High-Performance Production Query Indexes ─────────────────────────────
CREATE INDEX IF NOT EXISTS idx_offers_published_active 
  ON offers (valid_to, updated_at DESC) 
  WHERE db_status = 'PUBLISHED';

CREATE INDEX IF NOT EXISTS idx_offers_published_bank 
  ON offers (bank, valid_to, updated_at DESC) 
  WHERE db_status = 'PUBLISHED';

CREATE INDEX IF NOT EXISTS idx_offers_published_category 
  ON offers (category) 
  WHERE db_status = 'PUBLISHED';

CREATE INDEX IF NOT EXISTS idx_offers_published_scope 
  ON offers (location_scope) 
  WHERE db_status = 'PUBLISHED';

CREATE INDEX IF NOT EXISTS idx_offers_published_merchant 
  ON offers (canonical_merchant) 
  WHERE db_status = 'PUBLISHED';

CREATE INDEX IF NOT EXISTS idx_offers_geo_locations_gin 
  ON offers USING gin (geo_locations);

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_offers_title_trgm 
  ON offers USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_offers_merchant_trgm 
  ON offers USING gin (merchant_name gin_trgm_ops);

-- ── PostGIS Spatial Extension & Geospatial Geometry ──────────────────────────
CREATE EXTENSION IF NOT EXISTS postgis;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS geom geography(Point, 4326);
CREATE INDEX IF NOT EXISTS idx_offers_geom_gist ON offers USING GIST (geom);

-- Composite filter index for nearby + published list predicates (db_status, valid_to).
-- Partial published indexes above cover common list sorts; this composite supports
-- the nearby path's status+expiry filter without a sequential scan.
CREATE INDEX IF NOT EXISTS idx_offers_db_status_valid_to
  ON offers (db_status, valid_to);

-- ── Denormalized physical branches for nearby discovery ───────────────────────
-- Avoids expensive jsonb_array_elements + Haversine on every nearby request.
-- Each row is one branch point; geom is PostGIS geography(Point,4326) so
-- ST_DWithin / ST_Distance use the GIST index (spheroid-safe at poles & large radii).
-- offers.geo_locations JSONB remains the API evidence payload (immutable raw_offer
-- is never mutated; this table is derived projection only).
CREATE TABLE IF NOT EXISTS offer_branches (
  id               UUID             PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id         UUID             NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  branch_name      TEXT,
  branch_address   TEXT,
  lat              DOUBLE PRECISION NOT NULL,
  lng              DOUBLE PRECISION NOT NULL,
  confidence       REAL,
  geom             geography(Point, 4326) NOT NULL,
  created_at       TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  CHECK (lat BETWEEN -90.0 AND 90.0),
  CHECK (lng BETWEEN -180.0 AND 180.0)
);

CREATE INDEX IF NOT EXISTS idx_offer_branches_offer_id
  ON offer_branches (offer_id);

-- Spatial GIST index — enables index-assisted ST_DWithin for nearby queries.
CREATE INDEX IF NOT EXISTS idx_offer_branches_geom_gist
  ON offer_branches USING GIST (geom);

-- Fallback B-tree bounds helpers when a planner chooses lat/lng range prefilter.
CREATE INDEX IF NOT EXISTS idx_offer_branches_lat_lng
  ON offer_branches (lat, lng);

-- Idempotent backfill from geo_locations JSONB (supports both lat/lng and latitude/longitude keys).
-- Skips ONLINE/NATIONWIDE/UNRESOLVED scopes, unconfirmed hits, and malformed coordinates.
-- Does not invent coordinates (no false location precision).
INSERT INTO offer_branches (offer_id, branch_name, branch_address, lat, lng, confidence, geom)
SELECT
  o.id,
  COALESCE(loc->>'name', loc->>'branchName'),
  COALESCE(loc->>'address', loc->>'formattedAddress', loc->>'originalAddress'),
  branch_lat,
  branch_lng,
  CASE
    WHEN (loc->>'confidence') ~ '^[0-9]+(\\.[0-9]+)?$' THEN (loc->>'confidence')::real
    ELSE NULL
  END,
  ST_SetSRID(ST_MakePoint(branch_lng, branch_lat), 4326)::geography
FROM offers o
CROSS JOIN LATERAL jsonb_array_elements(
  CASE
    WHEN o.geo_locations IS NOT NULL AND jsonb_typeof(o.geo_locations) = 'array'
    THEN o.geo_locations
    ELSE '[]'::jsonb
  END
) AS loc
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN jsonb_typeof(loc) = 'object'
        AND COALESCE(loc->>'lat', loc->>'latitude') ~ '^-?[0-9]{1,3}(\\.[0-9]+)?$'
      THEN COALESCE(loc->>'lat', loc->>'latitude')::double precision
      ELSE NULL
    END AS branch_lat,
    CASE
      WHEN jsonb_typeof(loc) = 'object'
        AND COALESCE(loc->>'lng', loc->>'longitude') ~ '^-?[0-9]{1,3}(\\.[0-9]+)?$'
      THEN COALESCE(loc->>'lng', loc->>'longitude')::double precision
      ELSE NULL
    END AS branch_lng
) coords
WHERE (o.location_scope IS NULL OR o.location_scope NOT IN ('ONLINE', 'NATIONWIDE', 'UNRESOLVED'))
  AND COALESCE(loc->>'confirmed', 'true') <> 'false'
  AND COALESCE(loc->>'success', 'true') <> 'false'
  AND COALESCE(loc->>'coordinate_status', loc->>'coordinateStatus', 'VERIFIED') IN ('VERIFIED')
  AND COALESCE(loc->>'participation_status', loc->>'participationStatus', 'SOURCE_VERIFIED')
      NOT IN ('UNCONFIRMED', 'EXCLUDED')
  AND branch_lat IS NOT NULL
  AND branch_lng IS NOT NULL
  AND branch_lat BETWEEN 5.9 AND 10.0
  AND branch_lng BETWEEN 79.5 AND 82.0
  AND NOT (abs(branch_lat - 7.8731) < 0.05 AND abs(branch_lng - 80.7718) < 0.05)
  AND NOT EXISTS (
    SELECT 1 FROM offer_branches ob
    WHERE ob.offer_id = o.id
      AND abs(ob.lat - branch_lat) < 1e-7
      AND abs(ob.lng - branch_lng) < 1e-7
  );

-- Keep offers.geom as the nearest/primary branch for admin single-point tools.
UPDATE offers o
SET geom = sub.geom,
    updated_at = NOW()
FROM (
  SELECT DISTINCT ON (ob.offer_id)
    ob.offer_id,
    ob.geom
  FROM offer_branches ob
  ORDER BY ob.offer_id, ob.created_at ASC
) sub
WHERE o.id = sub.offer_id
  AND o.geom IS NULL;

-- ── Distributed Scraper Orchestration & Durable Leases with Fencing ──────────
CREATE TABLE IF NOT EXISTS scraper_leases (
  bank             TEXT PRIMARY KEY,
  job_id           TEXT NOT NULL,
  instance_id      TEXT NOT NULL,
  lease_generation BIGINT NOT NULL DEFAULT 1,
  acquired_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  heartbeat_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at       TIMESTAMPTZ NOT NULL,
  released_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_scraper_leases_expires ON scraper_leases (expires_at) WHERE released_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_scraper_leases_fencing ON scraper_leases (bank, job_id, lease_generation) WHERE released_at IS NULL;

CREATE TABLE IF NOT EXISTS scheduler_config (
  id            TEXT PRIMARY KEY,
  bank          TEXT,
  enabled       BOOLEAN NOT NULL DEFAULT FALSE,
  cron_expr     TEXT,
  timeout_ms    INTEGER,
  max_retries   INTEGER DEFAULT 2,
  concurrency   INTEGER DEFAULT 2,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by    TEXT NOT NULL DEFAULT 'system',
  last_run_at   TIMESTAMPTZ,
  last_status   TEXT DEFAULT 'idle',
  retry_count   INTEGER DEFAULT 0
);

-- ── Consumer engagement (banners + submit-offer prompt) ──────────────────────
-- Numbered migration: 007_consumer_engagement.sql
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
  -- Hero carousel: PROMOTIONAL image/CTA, FEATURED_OFFERS, or MIXED (promo slide + offers)
  banner_type      TEXT NOT NULL DEFAULT 'PROMOTIONAL',
  badge_text       TEXT,
  featured_mode    TEXT,
  featured_offer_ids UUID[] NOT NULL DEFAULT '{}',
  featured_limit   INTEGER NOT NULL DEFAULT 5,
  background_color TEXT,
  text_color       TEXT,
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
  ),
  CONSTRAINT consumer_banners_banner_type_check CHECK (
    banner_type IN ('PROMOTIONAL', 'FEATURED_OFFERS', 'MIXED')
  ),
  CONSTRAINT consumer_banners_featured_mode_check CHECK (
    featured_mode IS NULL
    OR featured_mode IN ('MANUAL', 'HIGHEST_DISCOUNT', 'RECENTLY_PUBLISHED', 'NEARBY')
  ),
  CONSTRAINT consumer_banners_featured_limit_check CHECK (
    featured_limit BETWEEN 1 AND 5
  ),
  CONSTRAINT consumer_banners_featured_requires_mode_check CHECK (
    banner_type NOT IN ('FEATURED_OFFERS', 'MIXED') OR featured_mode IS NOT NULL
  )
);
CREATE INDEX IF NOT EXISTS idx_consumer_banners_public
  ON consumer_banners (placement, is_active, priority ASC)
  WHERE is_active = TRUE;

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

-- ── In-app customer feedback (vote drawer questionnaire) ─────────────────────
-- Numbered migration: 012_consumer_feedback.sql
CREATE TABLE IF NOT EXISTS consumer_feedback_responses (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  answers     JSONB NOT NULL,
  source      TEXT,
  locale      TEXT,
  user_agent  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT consumer_feedback_answers_object CHECK (jsonb_typeof(answers) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_consumer_feedback_created
  ON consumer_feedback_responses (created_at DESC);

-- ── Push notifications + anonymous device tokens (privacy-first) ─────────────
-- Numbered migration: 008_push_notifications.sql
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

-- ── Site seasonal effects (homepage ambient overlays) ────────────────────────
-- Numbered migration: 009_site_effects.sql
CREATE TABLE IF NOT EXISTS site_effects_config (
  id            TEXT PRIMARY KEY DEFAULT 'default',
  enabled       BOOLEAN NOT NULL DEFAULT FALSE,
  effect_type   TEXT NOT NULL DEFAULT 'none',
  intensity     TEXT NOT NULL DEFAULT 'medium',
  scope         TEXT NOT NULL DEFAULT 'homepage',
  label         TEXT,
  active_from   TIMESTAMPTZ,
  active_to     TIMESTAMPTZ,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT site_effects_config_id_check CHECK (id = 'default'),
  CONSTRAINT site_effects_effect_type_check CHECK (
    effect_type IN ('none', 'snow', 'sparkle', 'confetti', 'hearts', 'lanterns')
  ),
  CONSTRAINT site_effects_intensity_check CHECK (
    intensity IN ('low', 'medium', 'high')
  ),
  CONSTRAINT site_effects_scope_check CHECK (
    scope IN ('homepage', 'sitewide')
  ),
  CONSTRAINT site_effects_window_check CHECK (
    active_from IS NULL OR active_to IS NULL OR active_from <= active_to
  )
);
INSERT INTO site_effects_config (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

-- ── Merchants (shop/brand entities) + bank logo metadata ─────────────────────
-- Numbered migration: 010_merchants.sql
CREATE TABLE IF NOT EXISTS merchants (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug               TEXT NOT NULL,
  display_name       TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'DRAFT',
  logo_url           TEXT,
  logo_storage_key   TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT merchants_slug_unique UNIQUE (slug),
  CONSTRAINT merchants_status_check CHECK (
    status IN ('DRAFT', 'ACTIVE', 'HIDDEN', 'MERGED')
  )
);
CREATE INDEX IF NOT EXISTS idx_merchants_status ON merchants (status);
CREATE INDEX IF NOT EXISTS idx_merchants_display_name ON merchants (display_name);

CREATE TABLE IF NOT EXISTS merchant_aliases (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id   UUID NOT NULL REFERENCES merchants (id) ON DELETE CASCADE,
  alias         TEXT NOT NULL,
  source        TEXT NOT NULL DEFAULT 'MANUAL',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT merchant_aliases_alias_unique UNIQUE (alias),
  CONSTRAINT merchant_aliases_source_check CHECK (
    source IN ('CATALOG', 'SCRAPE', 'MANUAL', 'USER_CLAIM')
  )
);
CREATE INDEX IF NOT EXISTS idx_merchant_aliases_merchant ON merchant_aliases (merchant_id);

CREATE TABLE IF NOT EXISTS banks (
  code               TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  logo_url           TEXT,
  logo_storage_key   TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO banks (code, name) VALUES
  ('hnb', 'Hatton National Bank'),
  ('boc', 'Bank of Ceylon'),
  ('peoples', 'People''s Bank'),
  ('nsb', 'National Savings Bank'),
  ('sampath', 'Sampath Bank'),
  ('seylan', 'Seylan Bank'),
  ('ndb', 'NDB Bank'),
  ('dfcc', 'DFCC Bank'),
  ('pabc', 'Pan Asia Bank'),
  ('combank', 'Commercial Bank of Ceylon')
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW();

ALTER TABLE offers ADD COLUMN IF NOT EXISTS merchant_id UUID REFERENCES merchants (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_offers_merchant_id ON offers (merchant_id);


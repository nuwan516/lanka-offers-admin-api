-- Migration 011: Homepage hero banner types (PROMOTIONAL | FEATURED_OFFERS).
-- Extends consumer_banners — no parallel table. Existing rows stay PROMOTIONAL.

ALTER TABLE consumer_banners
  ADD COLUMN IF NOT EXISTS banner_type TEXT NOT NULL DEFAULT 'PROMOTIONAL',
  ADD COLUMN IF NOT EXISTS badge_text TEXT,
  ADD COLUMN IF NOT EXISTS featured_mode TEXT,
  ADD COLUMN IF NOT EXISTS featured_offer_ids UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS featured_limit INTEGER NOT NULL DEFAULT 5;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'consumer_banners_banner_type_check'
  ) THEN
    ALTER TABLE consumer_banners
      ADD CONSTRAINT consumer_banners_banner_type_check
      CHECK (banner_type IN ('PROMOTIONAL', 'FEATURED_OFFERS'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'consumer_banners_featured_mode_check'
  ) THEN
    ALTER TABLE consumer_banners
      ADD CONSTRAINT consumer_banners_featured_mode_check
      CHECK (
        featured_mode IS NULL
        OR featured_mode IN ('MANUAL', 'HIGHEST_DISCOUNT', 'RECENTLY_PUBLISHED')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'consumer_banners_featured_limit_check'
  ) THEN
    ALTER TABLE consumer_banners
      ADD CONSTRAINT consumer_banners_featured_limit_check
      CHECK (featured_limit BETWEEN 1 AND 5);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'consumer_banners_featured_requires_mode_check'
  ) THEN
    ALTER TABLE consumer_banners
      ADD CONSTRAINT consumer_banners_featured_requires_mode_check
      CHECK (
        banner_type <> 'FEATURED_OFFERS'
        OR featured_mode IS NOT NULL
      );
  END IF;
END $$;

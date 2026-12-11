-- Migration 013: Extend consumer_banners for MIXED hero banners, NEARBY featured mode, and optional colors.
-- Keeps all existing columns intact so existing banners and clients continue working unchanged.

ALTER TABLE consumer_banners
  ADD COLUMN IF NOT EXISTS background_color TEXT,
  ADD COLUMN IF NOT EXISTS text_color TEXT;

ALTER TABLE consumer_banners DROP CONSTRAINT IF EXISTS consumer_banners_banner_type_check;
ALTER TABLE consumer_banners
  ADD CONSTRAINT consumer_banners_banner_type_check
  CHECK (banner_type IN ('PROMOTIONAL', 'FEATURED_OFFERS', 'MIXED'));

ALTER TABLE consumer_banners DROP CONSTRAINT IF EXISTS consumer_banners_featured_mode_check;
ALTER TABLE consumer_banners
  ADD CONSTRAINT consumer_banners_featured_mode_check
  CHECK (
    featured_mode IS NULL
    OR featured_mode IN ('MANUAL', 'HIGHEST_DISCOUNT', 'RECENTLY_PUBLISHED', 'NEARBY')
  );

ALTER TABLE consumer_banners DROP CONSTRAINT IF EXISTS consumer_banners_featured_requires_mode_check;
ALTER TABLE consumer_banners
  ADD CONSTRAINT consumer_banners_featured_requires_mode_check
  CHECK (
    banner_type NOT IN ('FEATURED_OFFERS', 'MIXED')
    OR featured_mode IS NOT NULL
  );

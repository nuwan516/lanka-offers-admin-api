-- Move legacy Neon tables aside so rewrite can own public.offers / public.locations.
-- Detect legacy by absence of raw_offer on public.offers.
-- Idempotent: no-op when already rewrite-shaped or already quarantined.
-- TODO(cutover): remove after Neon migration 2026-11-26

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'offers'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'offers' AND column_name = 'raw_offer'
  ) THEN
    CREATE SCHEMA IF NOT EXISTS legacy;

    ALTER TABLE IF EXISTS public.offers SET SCHEMA legacy;
    ALTER TABLE IF EXISTS public.locations SET SCHEMA legacy;
    ALTER TABLE IF EXISTS public.raw_data SET SCHEMA legacy;
    ALTER TABLE IF EXISTS public.offer_validations SET SCHEMA legacy;
    ALTER TABLE IF EXISTS public.validation_jobs SET SCHEMA legacy;
    ALTER TABLE IF EXISTS public.llm_validation_cache SET SCHEMA legacy;
    ALTER TABLE IF EXISTS public.scrape_logs SET SCHEMA legacy;
  END IF;
END $$;

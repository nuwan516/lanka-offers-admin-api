-- Migration 006: helpers for legacy → rewrite cutover (no drops).
-- Views expose quarantined legacy data for ETL scripts when present.

CREATE SCHEMA IF NOT EXISTS legacy;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'legacy' AND table_name = 'offers'
  ) THEN
    EXECUTE 'CREATE OR REPLACE VIEW legacy.v_offers_source AS SELECT * FROM legacy.offers';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'legacy' AND table_name = 'locations'
  ) THEN
    EXECUTE 'CREATE OR REPLACE VIEW legacy.v_locations_source AS SELECT * FROM legacy.locations';
  END IF;
END $$;

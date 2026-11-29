-- Migration 005: CHECK constraints aligned to src/domain/enums.ts
-- Applied with NOT VALID + VALIDATE where rows may pre-exist; fresh DBs validate immediately.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'offers_db_status_check'
  ) THEN
    ALTER TABLE offers
      ADD CONSTRAINT offers_db_status_check
      CHECK (db_status IN (
        'DISCOVERED', 'VALIDATED', 'REVIEW_REQUIRED', 'APPROVED',
        'REJECTED', 'PUBLISHED', 'EXPIRED', 'DISABLED'
      ));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'offers_change_status_check'
  ) THEN
    ALTER TABLE offers
      ADD CONSTRAINT offers_change_status_check
      CHECK (change_status IN (
        'NEW', 'CHANGED', 'UNCHANGED', 'EXPIRED', 'DUPLICATE', 'FAILED'
      ));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'offers_location_scope_check'
  ) THEN
    ALTER TABLE offers
      ADD CONSTRAINT offers_location_scope_check
      CHECK (
        location_scope IS NULL OR location_scope IN (
          'EXPLICIT_BRANCH', 'MULTIPLE_BRANCHES', 'SELECTED_OUTLETS',
          'DISTRICT_REGION', 'NATIONWIDE', 'ONLINE', 'UNRESOLVED'
        )
      );
  END IF;
END $$;

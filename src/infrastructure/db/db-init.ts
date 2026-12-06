import { pool } from './db-client';
import { ruleConfigRepository } from './rule-config.repository';
import { seedGoldenCases } from './seed-golden-cases';

const BANK_PARSER_RULE_SEED = [
  { bank: 'hnb', field: 'merchant_name', rule_type: 'regex', pattern: 'Merchant\\s*:\\s*([^\\n]+?)(?=\\s*(?:Offer|Period|Eligibility|Contact|Location|Special|General|$))', flags: 'i', capture_group: 1, notes: 'Extracts merchant name from "Merchant: ..." block in offer text' },
  { bank: 'hnb', field: 'discount_pct', rule_type: 'regex', pattern: '(\\d+(?:\\.\\d+)?)\\s*%\\s*(?:off|discount)', flags: 'i', capture_group: 1, notes: 'Extracts discount % e.g. "20% off"' },
  { bank: 'hnb', field: 'transaction_min', rule_type: 'regex', pattern: 'Rs\\.?\\s*([\\d,.]+(?:\\s*(?:Million|Lakh|Mn|k|m))?)\\s*(?:to|[-–])\\s*Rs\\.?\\s*[\\d,.]+', flags: 'i', capture_group: 1, notes: 'Extracts minimum spend e.g. "Rs. 5,000 to Rs. 50,000"' },
  { bank: 'hnb', field: 'transaction_max', rule_type: 'regex', pattern: 'Rs\\.?\\s*[\\d,.]+(?:\\s*(?:Million|Lakh|Mn|k|m))?\\s*(?:to|[-–])\\s*Rs\\.?\\s*([\\d,.]+(?:\\s*(?:Million|Lakh|Mn|k|m))?)', flags: 'i', capture_group: 1, notes: 'Extracts maximum spend from same range pattern' },
  { bank: 'hnb', field: 'card_types', rule_type: 'keyword_list', pattern: 'credit card,debit card,visa,mastercard,amex,american express', flags: 'i', capture_group: 0, notes: 'Keywords to detect eligible card types' },
  { bank: 'hnb', field: 'booking_required', rule_type: 'keyword_list', pattern: 'reservation,booking,advance booking,prior reservation', flags: 'i', capture_group: 0, notes: 'Keywords indicating booking is required' },
  { bank: 'hnb', field: 'installment_rate', rule_type: 'regex', pattern: '(\\d+(?:\\.\\d+)?)\\s*%\\s+\\d+\\s*months', flags: 'i', capture_group: 1, notes: 'Extracts installment interest rate' },
  { bank: 'boc', field: 'merchant_name', rule_type: 'field_map', pattern: 'title', flags: '', capture_group: 0, notes: 'BOC uses the offer title as merchant name' },
  { bank: 'boc', field: 'discount_pct', rule_type: 'regex', pattern: '(\\d+(?:\\.\\d+)?)\\s*%', flags: 'i', capture_group: 1, notes: 'Extracts % from offerValue or description' },
  { bank: 'boc', field: 'card_types', rule_type: 'keyword_list', pattern: 'credit,debit,visa,master', flags: 'i', capture_group: 0, notes: 'BOC card type keywords' },
  { bank: 'boc', field: 'booking_required', rule_type: 'keyword_list', pattern: 'reservation,booking,prior booking', flags: 'i', capture_group: 0, notes: 'BOC booking requirement keywords' },
  { bank: 'sampath', field: 'merchant_name', rule_type: 'field_map', pattern: 'company_name', flags: '', capture_group: 0, notes: 'Sampath API provides company_name; fallback: merchant_name or title' },
  { bank: 'sampath', field: 'discount_pct', rule_type: 'field_map', pattern: 'short_discount', flags: '', capture_group: 0, notes: 'Sampath provides discount value in short_discount field' },
  { bank: 'sampath', field: 'card_types', rule_type: 'field_map', pattern: 'eligible_cards', flags: '', capture_group: 0, notes: 'Sampath eligible_cards is an array field' },
  { bank: 'sampath', field: 'booking_required', rule_type: 'keyword_list', pattern: 'reservation,booking,advance booking', flags: 'i', capture_group: 0, notes: 'Sampath booking requirement keywords in promotion_details' },
  { bank: 'sampath', field: 'transaction_min', rule_type: 'regex', pattern: 'Rs\\.?\\s*([\\d,.]+)\\s*(?:minimum|min)', flags: 'i', capture_group: 1, notes: 'Minimum spend from promotion text' },
  { bank: 'ndb', field: 'merchant_name', rule_type: 'regex', pattern: 'Merchant\\s*:\\s*([^\\n]+)', flags: 'i', capture_group: 1, notes: 'NDB offer text often has "Merchant: ..." label' },
  { bank: 'ndb', field: 'discount_pct', rule_type: 'regex', pattern: '(\\d+(?:\\.\\d+)?)\\s*%\\s*(?:off|discount|cashback)', flags: 'i', capture_group: 1, notes: 'NDB discount percentage' },
  { bank: 'ndb', field: 'card_types', rule_type: 'keyword_list', pattern: 'credit,debit,visa,master,amex', flags: 'i', capture_group: 0, notes: 'NDB card type keywords' },
  { bank: 'ndb', field: 'transaction_min', rule_type: 'regex', pattern: 'Rs\\.?\\s*([\\d,.]+(?:,\\d{3})*)\\s*(?:and above|minimum|or above|\\+)', flags: 'i', capture_group: 1, notes: 'Minimum transaction amount' },
  { bank: 'ndb', field: 'booking_required', rule_type: 'keyword_list', pattern: 'reservation,booking,prior booking,advance', flags: 'i', capture_group: 0, notes: 'Booking requirement keywords' },
  { bank: 'dfcc', field: 'merchant_name', rule_type: 'regex', pattern: 'Merchant\\s*:\\s*([^\\n]+)', flags: 'i', capture_group: 1, notes: 'DFCC merchant name label in text' },
  { bank: 'dfcc', field: 'discount_pct', rule_type: 'regex', pattern: '(\\d+(?:\\.\\d+)?)\\s*%\\s*(?:off|discount|cashback)', flags: 'i', capture_group: 1, notes: 'DFCC discount percentage' },
  { bank: 'dfcc', field: 'card_types', rule_type: 'keyword_list', pattern: 'credit,debit,visa,master,amex', flags: 'i', capture_group: 0, notes: 'DFCC card type keywords' },
  { bank: 'dfcc', field: 'transaction_min', rule_type: 'regex', pattern: 'Rs\\.?\\s*([\\d,.]+)\\s*(?:minimum|and above|or more)', flags: 'i', capture_group: 1, notes: 'Minimum transaction' },
  { bank: 'seylan', field: 'merchant_name', rule_type: 'regex', pattern: 'Merchant\\s*:\\s*([^\\n]+)', flags: 'i', capture_group: 1, notes: 'Seylan merchant label extraction' },
  { bank: 'seylan', field: 'discount_pct', rule_type: 'regex', pattern: '(\\d+(?:\\.\\d+)?)\\s*%\\s*(?:off|discount)', flags: 'i', capture_group: 1, notes: 'Seylan discount percentage' },
  { bank: 'seylan', field: 'card_types', rule_type: 'keyword_list', pattern: 'credit,debit,visa,master,amex', flags: 'i', capture_group: 0, notes: 'Seylan card type keywords' },
  { bank: 'seylan', field: 'transaction_min', rule_type: 'regex', pattern: 'Rs\\.?\\s*([\\d,.]+)\\s*(?:minimum|and above)', flags: 'i', capture_group: 1, notes: 'Seylan minimum spend' },
  { bank: 'peoples', field: 'merchant_name', rule_type: 'regex', pattern: 'Merchant\\s*:\\s*([^\\n]+)', flags: 'i', capture_group: 1, notes: "People's Bank merchant label" },
  { bank: 'peoples', field: 'discount_pct', rule_type: 'regex', pattern: '(\\d+(?:\\.\\d+)?)\\s*%\\s*(?:off|discount)', flags: 'i', capture_group: 1, notes: "People's Bank discount %" },
  { bank: 'peoples', field: 'card_types', rule_type: 'keyword_list', pattern: 'credit,debit,visa,master', flags: 'i', capture_group: 0, notes: "People's Bank card types" },
  { bank: 'pabc', field: 'merchant_name', rule_type: 'regex', pattern: 'Merchant\\s*:\\s*([^\\n]+)', flags: 'i', capture_group: 1, notes: 'PABC merchant label extraction' },
  { bank: 'pabc', field: 'discount_pct', rule_type: 'regex', pattern: '(\\d+(?:\\.\\d+)?)\\s*%\\s*(?:off|discount|cashback)', flags: 'i', capture_group: 1, notes: 'PABC discount percentage' },
  { bank: 'pabc', field: 'card_types', rule_type: 'keyword_list', pattern: 'credit,debit,visa,master,amex', flags: 'i', capture_group: 0, notes: 'PABC card type keywords' },
  { bank: 'pabc', field: 'transaction_min', rule_type: 'regex', pattern: 'Rs\\.?\\s*([\\d,.]+)\\s*(?:minimum|and above|or above)', flags: 'i', capture_group: 1, notes: 'PABC minimum transaction amount' },
  { bank: 'nsb', field: 'merchant_name', rule_type: 'regex', pattern: 'Merchant\\s*:\\s*([^\\n]+)', flags: 'i', capture_group: 1, notes: 'NSB merchant label extraction' },
  { bank: 'nsb', field: 'discount_pct', rule_type: 'regex', pattern: '(\\d+(?:\\.\\d+)?)\\s*%\\s*(?:off|discount)', flags: 'i', capture_group: 1, notes: 'NSB discount percentage' },
  { bank: 'nsb', field: 'card_types', rule_type: 'keyword_list', pattern: 'credit,debit,visa,master', flags: 'i', capture_group: 0, notes: 'NSB card type keywords' },
  { bank: 'combank', field: 'merchant_name', rule_type: 'regex', pattern: 'Merchant\\s*:\\s*([^\\n]+)', flags: 'i', capture_group: 1, notes: 'COMBANK merchant label extraction' },
  { bank: 'combank', field: 'discount_pct', rule_type: 'regex', pattern: '(\\d+(?:\\.\\d+)?)\\s*%\\s*(?:off|discount|cashback)', flags: 'i', capture_group: 1, notes: 'COMBANK discount percentage' },
  { bank: 'combank', field: 'card_types', rule_type: 'keyword_list', pattern: 'credit,debit,visa,master,amex', flags: 'i', capture_group: 0, notes: 'COMBANK card type keywords' },
  { bank: 'combank', field: 'transaction_min', rule_type: 'regex', pattern: 'Rs\\.?\\s*([\\d,.]+)\\s*(?:minimum|and above|or more)', flags: 'i', capture_group: 1, notes: 'COMBANK minimum transaction' },
];

export async function initDatabaseSchemas(): Promise<void> {
  // Schema changes at boot are opt-in in every environment, not only production: a dev machine
  // whose .env points at Neon would otherwise migrate that database just by starting the API.
  // Use `npm run migrate` for an explicit migration, or AUTO_MIGRATE=true on a disposable database.
  // Note: AUTO_MIGRATE=true only runs the CREATE IF NOT EXISTS path below — it does NOT apply
  // numbered migrations (001–008). Consumer engagement / push tables still require `npm run migrate`.
  const autoMigrate = process.env.AUTO_MIGRATE === 'true';
  const skipStartupMigrations = process.env.SKIP_STARTUP_MIGRATIONS === 'true' || !autoMigrate;

  if (skipStartupMigrations) {
    console.log('[DB] Startup DDL skipped: set AUTO_MIGRATE=true (disposable databases only) or run `npm run migrate`. Checking schema readiness...');
    const readyCheck = await pool.query<{ count: string }>(
      `SELECT count(*)::int as count FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('offers', 'scraper_leases', 'scrape_runs')`
    );
    if (parseInt(readyCheck.rows[0]?.count || '0', 10) < 3) {
      console.warn('[DB] WARNING: Core tables missing. Ensure migrations were run via privileged migration runner.');
    } else {
      console.log('[DB] Core database schema verified ready.');
    }

    const engagementCheck = await pool.query<{ count: string }>(
      `SELECT count(*)::int as count FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name IN ('consumer_banners', 'submit_offer_prompt_config')`
    );
    if (parseInt(engagementCheck.rows[0]?.count || '0', 10) < 2) {
      console.warn(
        '[DB] WARNING: Consumer engagement tables missing (migration 007). Run `npm run migrate` — AUTO_MIGRATE does not apply numbered migrations.'
      );
    }

    const pushCheck = await pool.query<{ count: string }>(
      `SELECT count(*)::int as count FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name IN ('push_notifications', 'device_tokens', 'notification_reads')`
    );
    if (parseInt(pushCheck.rows[0]?.count || '0', 10) < 3) {
      console.warn(
        '[DB] WARNING: Push notification tables missing (migration 008). Run `npm run migrate` — AUTO_MIGRATE does not apply numbered migrations.'
      );
    }

    const effectsCheck = await pool.query<{ count: string }>(
      `SELECT count(*)::int as count FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = 'site_effects_config'`
    );
    if (parseInt(effectsCheck.rows[0]?.count || '0', 10) < 1) {
      console.warn(
        '[DB] WARNING: Site effects table missing (migration 009). Run `npm run migrate` — AUTO_MIGRATE does not apply numbered migrations.'
      );
    }
    return;
  }

  // 1. PostGIS Spatial Extension & Geospatial Geometry
  await pool.query('CREATE EXTENSION IF NOT EXISTS postgis;');
  await pool.query('ALTER TABLE offers ADD COLUMN IF NOT EXISTS geom geography(Point, 4326);');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_offers_geom_gist ON offers USING GIST (geom);');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_offers_db_status_valid_to ON offers (db_status, valid_to);');
  // Denormalized branches for index-assisted nearby (ST_DWithin) — see offer-branches.ts
  await pool.query(`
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
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_offer_branches_offer_id ON offer_branches (offer_id);');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_offer_branches_geom_gist ON offer_branches USING GIST (geom);');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_offer_branches_lat_lng ON offer_branches (lat, lng);');
  await pool.query('ALTER TABLE scrape_runs ADD COLUMN IF NOT EXISTS failure_classification TEXT;');
  await pool.query('ALTER TABLE scrape_runs ADD COLUMN IF NOT EXISTS job_id TEXT;');
  await pool.query('ALTER TABLE scrape_runs ADD COLUMN IF NOT EXISTS lease_generation BIGINT;');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_scrape_runs_job_fencing ON scrape_runs (bank, job_id, lease_generation);');

  // 2. Rule configs & custom rules
  await ruleConfigRepository.initRuleConfigs();

  // 3. Bank parser rules
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bank_parser_rules (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      bank          TEXT NOT NULL,
      field         TEXT NOT NULL,
      rule_type     TEXT NOT NULL,
      pattern       TEXT,
      flags         TEXT NOT NULL DEFAULT 'i',
      capture_group INT  NOT NULL DEFAULT 1,
      enabled       BOOLEAN NOT NULL DEFAULT true,
      notes         TEXT,
      is_builtin    BOOLEAN NOT NULL DEFAULT true,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE bank_parser_rules ADD COLUMN IF NOT EXISTS priority    INTEGER NOT NULL DEFAULT 100`);
  await pool.query(`ALTER TABLE bank_parser_rules ADD COLUMN IF NOT EXISTS source_path TEXT`);
  await pool.query(`ALTER TABLE bank_parser_rules ADD COLUMN IF NOT EXISTS category    TEXT`);
  await pool.query(`ALTER TABLE bank_parser_rules ADD COLUMN IF NOT EXISTS source_type TEXT`);
  await pool.query(`ALTER TABLE bank_parser_rules ADD COLUMN IF NOT EXISTS version     INTEGER NOT NULL DEFAULT 1`);
  await pool.query(`ALTER TABLE bank_parser_rules ADD COLUMN IF NOT EXISTS status      TEXT NOT NULL DEFAULT 'active'`);
  await pool.query(`CREATE INDEX IF NOT EXISTS bpr_bank_field_priority_idx ON bank_parser_rules (bank, field, priority ASC)`);

  const countBpr = await pool.query('SELECT COUNT(*) FROM bank_parser_rules WHERE is_builtin = true');
  if (parseInt(countBpr.rows[0].count) === 0) {
    for (const r of BANK_PARSER_RULE_SEED) {
      await pool.query(
        `INSERT INTO bank_parser_rules (bank, field, rule_type, pattern, flags, capture_group, notes, is_builtin)
         VALUES ($1, $2, $3, $4, $5, $6, $7, true)`,
        [r.bank, r.field, r.rule_type, r.pattern ?? null, r.flags, r.capture_group, r.notes ?? null]
      );
    }
  }

  // 4. Cost control tables & Zero-cost control layer
  await pool.query(`
    CREATE TABLE IF NOT EXISTS external_api_usage (
      id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
      provider         TEXT        NOT NULL,
      service          TEXT        NOT NULL,
      period_key       TEXT        NOT NULL,
      request_count    INTEGER     NOT NULL DEFAULT 0,
      estimated_units  INTEGER     NOT NULL DEFAULT 0,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS external_api_usage_key_idx ON external_api_usage (provider, service, period_key)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS geo_cache (
      cache_key         TEXT        PRIMARY KEY,
      query_normalized  TEXT        NOT NULL,
      provider          TEXT        NOT NULL,
      result_json       JSONB       NOT NULL,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_verified_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at        TIMESTAMPTZ
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS geo_cache_expires_idx ON geo_cache (expires_at)`);

  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_validated_content_hash TEXT`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_prompt_version         TEXT`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_validator_version      TEXT`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_provider               TEXT`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_model                  TEXT`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_status                 TEXT`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS llm_validated_at           TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS geo_status                 TEXT DEFAULT 'unresolved'`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS geo_cache_key              TEXT`);

  // 5. Offer workflow tables
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS change_status  TEXT NOT NULL DEFAULT 'NEW'`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS manual_override JSONB NOT NULL DEFAULT '{}'`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS pending_candidate        JSONB`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS pending_lifecycle_status TEXT`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS pending_change_status    TEXT`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS pre_duplicate_change_status TEXT`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS pending_validation       JSONB`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS approved_at  TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS rejected_at  TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS image_source_url   TEXT`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS image_storage_key  TEXT`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS image_content_hash TEXT`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS image_mime_type    TEXT`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS image_size_bytes   INTEGER`);
  await pool.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS image_url          TEXT`);
  await pool.query(
    `CREATE INDEX IF NOT EXISTS offers_image_content_key_idx ON offers (image_content_hash) WHERE image_content_hash IS NOT NULL`,
  );
  await pool.query(`UPDATE offers SET db_status = 'PUBLISHED' WHERE db_status = 'active'`);
  await pool.query(`UPDATE offers SET db_status = 'DISABLED' WHERE db_status = 'disabled'`);
  await pool.query(`UPDATE offers SET db_status = 'EXPIRED'  WHERE db_status = 'expired'`);
  await pool.query(`CREATE INDEX IF NOT EXISTS offers_db_status_lifecycle_idx ON offers (db_status)`);

  await pool.query(`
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
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS orh_offer_idx ON offer_review_history (offer_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS offer_sync_runs (
      id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
      started_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      finished_at     TIMESTAMPTZ,
      status          TEXT        NOT NULL DEFAULT 'running',
      approved_count  INTEGER     DEFAULT 0,
      published_count INTEGER     DEFAULT 0,
      updated_count   INTEGER     DEFAULT 0,
      unchanged_count INTEGER     DEFAULT 0,
      failed_count    INTEGER     DEFAULT 0,
      triggered_by    TEXT        DEFAULT 'admin'
    )
  `);

  // 6. Duplicate detection tables
  await pool.query(`
    CREATE TABLE IF NOT EXISTS offer_duplicate_candidates (
      id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
      offer_id           UUID        NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
      candidate_offer_id UUID        NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
      score              INTEGER     NOT NULL,
      classification     TEXT        NOT NULL,
      reasons            JSONB       NOT NULL DEFAULT '[]',
      status             TEXT        NOT NULL DEFAULT 'PENDING',
      created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      reviewed_at        TIMESTAMPTZ,
      reviewed_by        TEXT,
      CHECK (offer_id <> candidate_offer_id)
    )
  `);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS odc_pair_idx ON offer_duplicate_candidates (offer_id, candidate_offer_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS odc_offer_idx ON offer_duplicate_candidates (offer_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS odc_candidate_idx ON offer_duplicate_candidates (candidate_offer_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS odc_status_idx ON offer_duplicate_candidates (status)`);

  // 7. Parser golden cases
  await pool.query(`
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
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS pgc_bank_field_idx ON parser_golden_cases (bank, field)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS pgc_offer_idx ON parser_golden_cases (offer_id)`);

  const countPgc = await pool.query('SELECT COUNT(*) FROM parser_golden_cases');
  if (parseInt(countPgc.rows[0].count) === 0) {
    await seedGoldenCases();
  }

  // 8. Distributed scraper leases and durable scheduler configuration
  await pool.query(`
    CREATE TABLE IF NOT EXISTS scraper_leases (
      bank             TEXT PRIMARY KEY,
      job_id           TEXT NOT NULL,
      instance_id      TEXT NOT NULL,
      lease_generation BIGINT NOT NULL DEFAULT 1,
      acquired_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      heartbeat_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at       TIMESTAMPTZ NOT NULL,
      released_at      TIMESTAMPTZ
    )
  `);
  await pool.query(`ALTER TABLE scraper_leases ADD COLUMN IF NOT EXISTS lease_generation BIGINT NOT NULL DEFAULT 1`);
  await pool.query(`ALTER TABLE scraper_leases ADD COLUMN IF NOT EXISTS heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_scraper_leases_expires ON scraper_leases (expires_at) WHERE released_at IS NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_scraper_leases_fencing ON scraper_leases (bank, job_id, lease_generation) WHERE released_at IS NULL`);

  await pool.query(`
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
    )
  `);
}

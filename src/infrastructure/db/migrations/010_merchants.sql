-- Migration 010: First-class merchants + bank logo metadata.
-- Bank = card offer sponsor. Merchant = shop/brand where the offer is redeemed.
-- offers.merchant_name / raw_offer stay as evidence; merchant_id is the link.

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

CREATE INDEX IF NOT EXISTS idx_merchant_aliases_merchant
  ON merchant_aliases (merchant_id);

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

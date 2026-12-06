-- Migration 009: Homepage / site seasonal effects (admin-driven ambient overlays).
-- Singleton config (id = 'default'). Clients only render allowlisted effectType presets.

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

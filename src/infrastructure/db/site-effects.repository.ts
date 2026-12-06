import { pool } from './db-client';
import type {
  SiteEffectIntensity,
  SiteEffectScope,
  SiteEffectType,
  SiteEffectsConfig,
} from '@/domain/site-effects';
import type { UpdateSiteEffectsInput } from '@/validation/schemas/site-effects.schema';

interface SiteEffectsRow {
  enabled: boolean;
  effect_type: SiteEffectType;
  intensity: SiteEffectIntensity;
  scope: SiteEffectScope;
  label: string | null;
  active_from: Date | string | null;
  active_to: Date | string | null;
  updated_at: Date | string;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return new Date(value).toISOString();
}

function mapRow(row: SiteEffectsRow): SiteEffectsConfig {
  return {
    enabled: row.enabled,
    effectType: row.effect_type,
    intensity: row.intensity,
    scope: row.scope,
    label: row.label,
    activeFrom: toIso(row.active_from),
    activeTo: toIso(row.active_to),
    updatedAt: toIso(row.updated_at) ?? new Date(0).toISOString(),
  };
}

const SELECT_COLS = `
  enabled, effect_type, intensity, scope, label, active_from, active_to, updated_at
`;

export class SiteEffectsRepository {
  public async getConfig(): Promise<SiteEffectsConfig> {
    const result = await pool.query<SiteEffectsRow>(
      `SELECT ${SELECT_COLS}
       FROM site_effects_config
       WHERE id = 'default'`
    );
    if (!result.rows[0]) {
      throw new Error('site_effects_config row missing — run migration 009');
    }
    return mapRow(result.rows[0]);
  }

  public async updateConfig(input: UpdateSiteEffectsInput): Promise<SiteEffectsConfig> {
    const result = await pool.query<SiteEffectsRow>(
      `UPDATE site_effects_config SET
         enabled     = COALESCE($1, enabled),
         effect_type = COALESCE($2, effect_type),
         intensity   = COALESCE($3, intensity),
         scope       = COALESCE($4, scope),
         label       = CASE WHEN $5::BOOLEAN THEN $6 ELSE label END,
         active_from = CASE WHEN $7::BOOLEAN THEN $8::TIMESTAMPTZ ELSE active_from END,
         active_to   = CASE WHEN $9::BOOLEAN THEN $10::TIMESTAMPTZ ELSE active_to END,
         updated_at  = NOW()
       WHERE id = 'default'
       RETURNING ${SELECT_COLS}`,
      [
        input.enabled ?? null,
        input.effectType ?? null,
        input.intensity ?? null,
        input.scope ?? null,
        input.label !== undefined,
        input.label ?? null,
        input.activeFrom !== undefined,
        input.activeFrom ?? null,
        input.activeTo !== undefined,
        input.activeTo ?? null,
      ]
    );
    if (!result.rows[0]) {
      throw new Error('site_effects_config row missing — run migration 009');
    }
    return mapRow(result.rows[0]);
  }
}

export const siteEffectsRepository = new SiteEffectsRepository();

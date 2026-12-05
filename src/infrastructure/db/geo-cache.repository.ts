/**
 * Geo cache + external API usage persistence.
 */

import { pool } from './db-client';
import type { GeoLocation } from '@/domain/offers';
import { syncOfferBranchesByUniqueId } from './offer-branches';

// ─── External API usage tracking ─────────────────────────────────────────────

export interface ApiUsageRow {
  provider: string;
  service: string;
  periodKey: string;
  requestCount: number;
  estimatedUnits: number | null;
}

function currentPeriodKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Record one (or more) external API call(s) against the current month's counter. */
export async function recordApiUsage(
  provider: string,
  service: string,
  units = 1,
  estimatedUnits = 0
): Promise<number> {
  const periodKey = currentPeriodKey();
  const res = await pool.query<{ request_count: number }>(
    `INSERT INTO external_api_usage (provider, service, period_key, request_count, estimated_units)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (provider, service, period_key) DO UPDATE SET
       request_count   = external_api_usage.request_count + EXCLUDED.request_count,
       estimated_units = external_api_usage.estimated_units + EXCLUDED.estimated_units,
       updated_at      = NOW()
     RETURNING request_count`,
    [provider, service, periodKey, units, estimatedUnits]
  );
  return res.rows[0].request_count;
}

/** Current-month usage count for a service (0 if never called this period). */
export async function getServiceUsage(service: string): Promise<number> {
  const res = await pool.query<{ total: string }>(
    `SELECT COALESCE(SUM(request_count), 0) AS total
     FROM external_api_usage WHERE service = $1 AND period_key = $2`,
    [service, currentPeriodKey()]
  );
  return Number(res.rows[0]?.total ?? 0);
}

/** All usage rows for the current period, for the admin status endpoint. */
export async function getCurrentPeriodUsage(): Promise<ApiUsageRow[]> {
  const res = await pool.query<{
    provider: string; service: string; period_key: string;
    request_count: number; estimated_units: string;
  }>(
    `SELECT provider, service, period_key, request_count, estimated_units
     FROM external_api_usage WHERE period_key = $1`,
    [currentPeriodKey()]
  );
  return res.rows.map((r) => ({
    provider: r.provider,
    service: r.service,
    periodKey: r.period_key,
    requestCount: r.request_count,
    estimatedUnits: r.estimated_units === null ? null : Number(r.estimated_units),
  }));
}

// ─── Persistent geo cache (Postgres tier) ────────────────────────────────────

export interface GeoCacheRow {
  cacheKey: string;
  queryNormalized: string;
  provider: string;
  resultJson: unknown;
  expiresAt: string | null;
}

export async function getGeoCacheEntry(cacheKey: string): Promise<GeoCacheRow | null> {
  const res = await pool.query<{
    cache_key: string; query_normalized: string; provider: string;
    result_json: unknown; expires_at: string | null;
  }>(
    `SELECT cache_key, query_normalized, provider, result_json, expires_at
     FROM geo_cache
     WHERE cache_key = $1 AND (expires_at IS NULL OR expires_at > NOW())`,
    [cacheKey]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    cacheKey: row.cache_key,
    queryNormalized: row.query_normalized,
    provider: row.provider,
    resultJson: row.result_json,
    expiresAt: row.expires_at,
  };
}

export async function setGeoCacheEntry(
  cacheKey: string,
  queryNormalized: string,
  provider: string,
  resultJson: unknown,
  ttlMs: number | null
): Promise<void> {
  const expiresAt = ttlMs ? new Date(Date.now() + ttlMs).toISOString() : null;
  await pool.query(
    `INSERT INTO geo_cache (cache_key, query_normalized, provider, result_json, expires_at, last_verified_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (cache_key) DO UPDATE SET
       result_json      = EXCLUDED.result_json,
       expires_at       = EXCLUDED.expires_at,
       last_verified_at = NOW()`,
    [cacheKey, queryNormalized, provider, JSON.stringify(resultJson), expiresAt]
  );
}

// ─── Persist geocoding results back onto the offer row ───────────────────────

export type GeoStatus = 'resolved' | 'unresolved' | 'quota_blocked';

/**
 * Write resolved geo locations back onto the offer record so they survive
 * outside `.geo-cache/`/output files. Only called for offers that were
 * actually (re-)geocoded this run.
 */
export async function updateOfferGeoLocations(
  uniqueId: string,
  geoLocations: GeoLocation[],
  status: GeoStatus,
  geoCacheKey: string | null
): Promise<void> {
  await pool.query(
    `UPDATE offers
     SET geo_locations = $2, geo_status = $3, geo_cache_key = $4, updated_at = NOW()
     WHERE unique_id = $1`,
    [uniqueId, JSON.stringify(geoLocations), status, geoCacheKey]
  );
  // Keep denormalized offer_branches + offers.geom in sync for PostGIS nearby queries.
  await syncOfferBranchesByUniqueId(uniqueId, geoLocations);
}


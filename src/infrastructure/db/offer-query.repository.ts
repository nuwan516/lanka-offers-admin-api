/**
 * Offer / scrape-run read helpers for admin API listing.
 */

import { pool } from './db-client';

// ─── Query helpers used by the API ───────────────────────────────────────────

export async function getOffers(filters: {
  bank?: string;
  status?: string;
  limit?: number;
  offset?: number;
}) {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let i = 1;

  if (filters.bank) { conditions.push(`bank = $${i++}`); params.push(filters.bank); }
  if (filters.status) { conditions.push(`db_status = $${i++}`); params.push(filters.status); }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = filters.limit ?? 50;
  const offset = filters.offset ?? 0;

  const rows = await pool.query(
    `SELECT id, unique_id, bank, title, category, card_type, merchant_name,
            discount_percentage, valid_from, valid_to, llm_score, llm_valid,
            rule_passed, rule_errors, rule_warnings, db_status, created_at, updated_at,
            scrape_run_id
     FROM offers
     ${where}
     ORDER BY updated_at DESC
     LIMIT $${i++} OFFSET $${i}`,
    [...params, limit, offset]
  );
  return rows.rows;
}

/**
 * Admin/public offer list used by GET /offers. Caller supplies the
 * visibility-scoped WHERE fragment from `buildOfferListQuery`.
 */
export async function listOffersWithCount(args: {
  whereSql: string;
  params: unknown[];
  nextParamIndex: number;
  isAdmin: boolean;
  limit: number;
  offset: number;
}): Promise<{ items: Record<string, unknown>[]; total: number }> {
  const lim = Math.min(Math.max(0, Number(args.limit) || 50), 500);
  const off = Math.max(0, Number(args.offset) || 0);
  let i = args.nextParamIndex;
  // Neon/pg can fail with "could not determine data type of parameter $N" for
  // bare LIMIT/OFFSET placeholders — cast explicitly.
  const limitSql = `LIMIT $${i++}::int OFFSET $${i}::int`;

  const adminSelect = `SELECT id, unique_id, bank, title, category, card_type, merchant_name,
              merchant_location, canonical_merchant, location_scope, discount_percentage, valid_from, valid_to, llm_score, llm_valid,
              rule_passed, rule_errors, rule_warnings, db_status, change_status,
              pending_candidate IS NOT NULL AS has_pending_candidate, pending_lifecycle_status,
              created_at, updated_at, scrape_run_id, content_hash, geo_locations, geo_status
           FROM offers ${args.whereSql}
           ORDER BY updated_at DESC, id ASC
           ${limitSql}`;

  const publicSelect = `SELECT id, unique_id, bank, source_url, title, category, card_type,
              merchant_name, merchant_location, canonical_merchant, location_scope,
              discount_percentage, valid_from, valid_to, card_eligibility,
              geo_locations, geo_status, raw_offer, rule_passed, db_status,
              created_at, updated_at
           FROM offers ${args.whereSql}
           ORDER BY updated_at DESC, id ASC
           ${limitSql}`;

  const [rows, countRes] = await Promise.all([
    pool.query(args.isAdmin ? adminSelect : publicSelect, [...args.params, lim, off]),
    pool.query(`SELECT COUNT(*)::int AS count FROM offers ${args.whereSql}`, args.params),
  ]);

  return {
    items: rows.rows,
    total: parseInt(countRes.rows[0].count, 10),
  };
}

export async function getOfferById(id: string) {
  const res = await pool.query(
    `SELECT o.*, vr.llm_reasoning, vr.llm_issues
     FROM offers o
     LEFT JOIN validation_reports vr ON vr.offer_id = o.id
     WHERE o.id::text = $1 OR o.unique_id = $1
     ORDER BY vr.created_at DESC
     LIMIT 1`,
    [id]
  );
  return res.rows[0] ?? null;
}

export async function getScrapeRuns(limit = 50) {
  const res = await pool.query(
    `SELECT * FROM scrape_runs ORDER BY started_at DESC LIMIT $1`,
    [limit]
  );
  return res.rows;
}

export async function getStats() {
  const res = await pool.query(`
    SELECT
      COUNT(*) FILTER (WHERE db_status = 'PUBLISHED')   AS active_offers,
      COUNT(*) FILTER (WHERE db_status != 'PUBLISHED')  AS inactive_offers,
      COUNT(*)                                        AS total_offers,
      COUNT(*) FILTER (WHERE llm_valid = true)        AS llm_valid,
      COUNT(*) FILTER (WHERE rule_passed = false)     AS rule_failed,
      AVG(llm_score) FILTER (WHERE llm_score IS NOT NULL) AS avg_llm_score
    FROM offers
  `);
  return res.rows[0];
}

#!/usr/bin/env ts-node
/**
 * ETL: legacy.offers + legacy.locations → public rewrite offers + offer_branches.
 * Conservative Stage-1 mapping: PUBLISHED only when previously production-visible.
 * Does not invent coordinates. Does not drop legacy tables.
 *
 * Usage (Neon branch only):
 *   npx ts-node -r tsconfig-paths/register scripts/cutover-legacy-to-rewrite.ts
 */

import 'dotenv/config';
import { Pool } from 'pg';

async function main() {
  const connStr = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!connStr) throw new Error('DATABASE_URL is not set');

  const pool = new Pool({ connectionString: connStr });

  const legacyCheck = await pool.query<{ exists: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'legacy' AND table_name = 'offers'
    ) AS exists
  `);
  if (!legacyCheck.rows[0]?.exists) {
    throw new Error('legacy.offers not found — run migrations 001–006 on a Neon branch first');
  }

  console.log('Inserting rewrite offers from legacy.offers…');
  const offersResult = await pool.query(`
    INSERT INTO public.offers (
      id, unique_id, bank, source_url, title, category, card_type,
      merchant_name, discount_percentage, valid_from, valid_to,
      raw_offer, content_hash, db_status, change_status, manual_override,
      location_scope, created_at, updated_at, published_at
    )
    SELECT
      gen_random_uuid(),
      lo.unique_id,
      lo.source,
      NULL,
      lo.title,
      lo.category,
      lo.card_type,
      lo.merchant_name,
      CASE WHEN lo.discount_percentage IS NULL THEN NULL ELSE lo.discount_percentage::text END,
      lo.valid_from::date,
      lo.valid_to::date,
      jsonb_build_object(
        'uniqueId', lo.unique_id,
        'source', lo.source,
        'sourceId', lo.source_id,
        'title', lo.title,
        'category', lo.category,
        'cardType', lo.card_type,
        'merchant', jsonb_build_object('name', lo.merchant_name),
        'offer', jsonb_build_object(
          'discountPercentage', lo.discount_percentage,
          'description', lo.discount_description
        ),
        'legacy', jsonb_build_object(
          'id', lo.id,
          'review_status', lo.review_status,
          'is_in_production', lo.is_in_production,
          'status', lo.status
        )
      ),
      NULL,
      CASE
        WHEN lo.is_in_production = true AND lo.status = 'active'
          THEN 'PUBLISHED'
        WHEN lo.review_status = 'approved'
          THEN 'APPROVED'
        WHEN lo.status IN ('expired', 'EXPIRED')
          THEN 'EXPIRED'
        WHEN lo.status IN ('disabled', 'DISABLED')
          THEN 'DISABLED'
        ELSE 'REVIEW_REQUIRED'
      END,
      'NEW',
      '{}'::jsonb,
      'UNRESOLVED',
      COALESCE(lo.created_at, NOW()),
      COALESCE(lo.updated_at, NOW()),
      CASE
        WHEN lo.is_in_production = true AND lo.status = 'active'
          THEN COALESCE(lo.pushed_to_db_at, lo.updated_at, NOW())
        ELSE NULL
      END
    FROM legacy.offers lo
    WHERE NOT EXISTS (
      SELECT 1 FROM public.offers po WHERE po.unique_id = lo.unique_id
    )
  `);
  console.log(`offers inserted: ${offersResult.rowCount ?? 0}`);

  console.log('Inserting offer_branches from legacy.locations (confirmed pins only)…');
  const branchesResult = await pool.query(`
    INSERT INTO public.offer_branches (
      offer_id, branch_name, branch_address, lat, lng, confidence, geom
    )
    SELECT
      po.id,
      ll.branch_name,
      COALESCE(ll.formatted_address, ll.search_address),
      ll.latitude,
      ll.longitude,
      NULL,
      ST_SetSRID(ST_MakePoint(ll.longitude, ll.latitude), 4326)::geography
    FROM legacy.locations ll
    JOIN legacy.offers lo ON lo.id = ll.offer_id
    JOIN public.offers po ON po.unique_id = lo.unique_id
    WHERE ll.success = true
      AND ll.latitude IS NOT NULL
      AND ll.longitude IS NOT NULL
      AND ll.latitude BETWEEN 5.9 AND 10.0
      AND ll.longitude BETWEEN 79.5 AND 82.0
      AND COALESCE(ll.location_type, '') NOT IN ('ONLINE', 'NONE')
      AND (po.location_scope IS NULL OR po.location_scope NOT IN ('ONLINE', 'NATIONWIDE'))
      AND NOT (abs(ll.latitude - 7.8731) < 0.05 AND abs(ll.longitude - 80.7718) < 0.05)
      AND NOT EXISTS (
        SELECT 1 FROM public.offer_branches ob
        WHERE ob.offer_id = po.id
          AND abs(ob.lat - ll.latitude) < 1e-7
          AND abs(ob.lng - ll.longitude) < 1e-7
      )
  `);
  console.log(`offer_branches inserted: ${branchesResult.rowCount ?? 0}`);

  const verify = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM legacy.offers) AS legacy_offers,
      (SELECT COUNT(*) FROM public.offers) AS rewrite_offers,
      (SELECT COUNT(*) FROM public.offers WHERE db_status = 'PUBLISHED') AS published,
      (SELECT COUNT(*) FROM legacy.locations) AS legacy_locations,
      (SELECT COUNT(*) FROM public.offer_branches) AS rewrite_branches,
      (SELECT COUNT(*) FROM public.offer_branches ob
         JOIN public.offers o ON o.id = ob.offer_id
         WHERE o.location_scope = 'ONLINE') AS online_with_branches
  `);
  console.log('verification:', verify.rows[0]);

  await pool.end();
}

main().catch((err) => {
  console.error('Cutover ETL failed:', err.message);
  process.exit(1);
});

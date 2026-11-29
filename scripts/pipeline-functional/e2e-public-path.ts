/**
 * Public-path checks against the safe e2e branch (same SQL shape as backend-api).
 */
import 'dotenv/config';
import { Pool } from 'pg';
import * as fs from 'fs';
import * as path from 'path';

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const host = process.env.DATABASE_URL?.match(/@([^/]+)/)?.[1] ?? 'unknown';

  const list = await pool.query(
    `SELECT id, unique_id, bank, title, db_status, valid_to, location_scope, geo_locations, geo_status
     FROM offers
     WHERE db_status = 'PUBLISHED'
       AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)
     ORDER BY updated_at DESC
     LIMIT 10`,
  );

  const detailId = list.rows[0]?.id;
  const detail = detailId
    ? await pool.query(
        `SELECT id, unique_id, bank, title, db_status, valid_to, location_scope,
                geo_locations, geo_status, image_url
         FROM offers
         WHERE id = $1
           AND db_status = 'PUBLISHED'
           AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)`,
        [detailId],
      )
    : { rows: [] };

  // Nearby: only published offers with real branch pins (offer_branches).
  const nearby = await pool.query(
    `SELECT o.unique_id, o.bank, o.title, o.db_status, b.lat, b.lng, b.branch_address
     FROM offers o
     JOIN offer_branches b ON b.offer_id = o.id
     WHERE o.db_status = 'PUBLISHED'
       AND (o.valid_to IS NULL OR o.valid_to >= CURRENT_DATE)
       AND b.lat IS NOT NULL AND b.lng IS NOT NULL
     LIMIT 20`,
  );

  const unpublished = await pool.query(
    `SELECT COUNT(*)::int AS n FROM offers WHERE db_status <> 'PUBLISHED'`,
  );

  // Confirm public SELECT list does not need raw_offer column at all
  const keys = detail.rows[0] ? Object.keys(detail.rows[0]) : [];
  const payload = {
    host,
    listCount: list.rows.length,
    listSample: list.rows.map((r) => ({
      unique_id: r.unique_id,
      bank: r.bank,
      title: r.title,
      location_scope: r.location_scope,
      geo_status: r.geo_status,
    })),
    detailKeys: keys,
    detailHasRawOffer: keys.includes('raw_offer'),
    nearbyPinnedCount: nearby.rows.length,
    nearbySample: nearby.rows.slice(0, 5),
    unpublishedCount: unpublished.rows[0].n,
  };

  const out = path.resolve(__dirname, '../../reports/pipeline-functional-test/e2e-public-path.json');
  fs.writeFileSync(out, JSON.stringify(payload, null, 2));
  console.log(JSON.stringify(payload, null, 2));
  await pool.end();
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

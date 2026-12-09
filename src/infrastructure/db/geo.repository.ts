import { pool } from './db-client';
import { nearbyScopePredicate } from './offer-branches';

export interface PostgisNearbyOffer {
  id: string;
  unique_id: string;
  bank: string;
  source_url: string | null;
  title: string;
  category: string | null;
  card_type: string | null;
  merchant_name: string | null;
  merchant_location: string | null;
  canonical_merchant: string | null;
  location_scope: string | null;
  discount_percentage: string | null;
  valid_from: string | null;
  valid_to: string | null;
  card_eligibility: unknown;
  geo_locations: unknown;
  geo_status: string | null;
  db_status: string;
  distance_km: number;
  matched_branch_name?: string | null;
  matched_branch_address?: string | null;
  created_at: string;
  updated_at: string;
}

export interface NearbyQueryOptions {
  lat: number;
  lng: number;
  radiusKm?: number;
  bank?: string;
  category?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface GeoStats {
  totalOffers: number;
  /** Dashboard contract (Overview / Geo pages). */
  offersWithGeom: number;
  offersWithoutGeom: number;
  coveragePercent: number;
  byBank: Array<{ bank: string; total: number; withGeom: number; coveragePercent: number }>;
  byLocationScope: Array<{ scope: string; count: number; withGeom: number }>;
  /** Legacy aliases kept for older callers. */
  geocodedOffers: number;
  unresolvedOffers: number;
  postgisGeometries: number;
  offerBranches: number;
  resolvedPercentage: number;
}

export class GeoRepository {
  /** Nearby via offer_branches + GIST ST_DWithin; PUBLISHED + unexpired only. */
  public async findNearbyOffers(options: NearbyQueryOptions): Promise<{
    items: PostgisNearbyOffer[];
    total: number;
    radiusKm: number;
  }> {
    const radiusKm = Math.min(Math.max(options.radiusKm ?? 25, 0.5), 100);
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const offset = Math.max(options.offset ?? 0, 0);

    const conditions: string[] = [
      "o.db_status = 'PUBLISHED'",
      `(o.valid_to IS NULL OR o.valid_to >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Colombo')::date)`,
      // ST_DWithin on geography uses metres; GIST index on offer_branches.geom.
      // Edge cases (poles / antimeridian / large radii): geography spheroid math —
      // no cos(lat) division, so polar queries remain correct.
      'ST_DWithin(b.geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3 * 1000.0)',
      nearbyScopePredicate('o.location_scope'),
    ];

    const params: unknown[] = [options.lat, options.lng, radiusKm];
    let paramIndex = 4;

    if (options.bank) {
      conditions.push(`o.bank = $${paramIndex++}`);
      params.push(options.bank.toLowerCase());
    }

    if (options.category) {
      conditions.push(`o.category ILIKE $${paramIndex++}`);
      params.push(options.category);
    }

    if (options.search) {
      conditions.push(
        `(o.title ILIKE $${paramIndex} OR o.merchant_name ILIKE $${paramIndex} OR o.canonical_merchant ILIKE $${paramIndex})`
      );
      params.push(`%${options.search}%`);
      paramIndex++;
    }

    const whereSql = `WHERE ${conditions.join(' AND ')}`;

    const sql = `
      WITH matched AS (
        SELECT
          o.id, o.unique_id, o.bank, o.source_url, o.title, o.category, o.card_type,
          o.merchant_name, o.merchant_location, o.canonical_merchant, o.location_scope,
          o.discount_percentage, o.valid_from, o.valid_to, o.card_eligibility,
          o.geo_locations, o.geo_status, o.db_status, o.created_at, o.updated_at,
          b.branch_name,
          b.branch_address,
          (ST_Distance(b.geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography) / 1000.0) AS dist_km
        FROM offer_branches b
        INNER JOIN offers o ON o.id = b.offer_id
        ${whereSql}
      ),
      nearest_per_offer AS (
        SELECT DISTINCT ON (id)
          id, unique_id, bank, source_url, title, category, card_type,
          merchant_name, merchant_location, canonical_merchant, location_scope,
          discount_percentage, valid_from, valid_to, card_eligibility,
          geo_locations, geo_status, db_status, created_at, updated_at,
          ROUND(dist_km::numeric, 1)::float AS distance_km,
          branch_name AS matched_branch_name,
          branch_address AS matched_branch_address
        FROM matched
        ORDER BY id, dist_km ASC
      ),
      with_total AS (
        SELECT *, COUNT(*) OVER()::int AS total_count
        FROM nearest_per_offer
      )
      SELECT *
      FROM with_total
      ORDER BY distance_km ASC, id ASC
      LIMIT $${paramIndex++} OFFSET $${paramIndex++}
    `;

    const res = await pool.query<PostgisNearbyOffer & { total_count: number }>(sql, [
      ...params,
      limit,
      offset,
    ]);

    return {
      items: res.rows.map(({ total_count: _t, ...row }) => row),
      total: res.rows[0]?.total_count ?? 0,
      radiusKm,
    };
  }

  /**
   * Aggregate statistics about geographic coverage and PostGIS point coverage.
   * Shape matches dashboard `ApiGeoStats` (offersWithGeom / coveragePercent / breakdowns).
   * Coverage uses `offers.geom` (synced from real branch points) — never invented coords.
   */
  public async getGeoStats(): Promise<GeoStats> {
    const [summaryRes, byBankRes, byScopeRes, branchCountRes] = await Promise.all([
      pool.query<{
        total_offers: string;
        with_geom: string;
        geocoded_offers: string;
        unresolved_offers: string;
        postgis_geometries: string;
      }>(`
        SELECT
          COUNT(*)::text AS total_offers,
          COUNT(*) FILTER (WHERE geom IS NOT NULL)::text AS with_geom,
          COUNT(*) FILTER (
            WHERE geo_status = 'resolved'
               OR (geo_locations IS NOT NULL AND jsonb_typeof(geo_locations) = 'array' AND jsonb_array_length(geo_locations) > 0)
          )::text AS geocoded_offers,
          COUNT(*) FILTER (
            WHERE COALESCE(location_scope, 'UNRESOLVED') NOT IN ('ONLINE', 'NATIONWIDE', 'SELECTED_OUTLETS')
              AND (
                geo_status IN ('unresolved', 'quota_blocked')
                OR ((geo_locations IS NULL OR geo_locations = '[]'::jsonb) AND merchant_location IS NOT NULL)
              )
          )::text AS unresolved_offers,
          COUNT(*) FILTER (WHERE geom IS NOT NULL)::text AS postgis_geometries
        FROM offers
        WHERE db_status = 'PUBLISHED'
      `),
      pool.query<{ bank: string; total: string; with_geom: string }>(`
        SELECT
          bank,
          COUNT(*)::text AS total,
          COUNT(*) FILTER (WHERE geom IS NOT NULL)::text AS with_geom
        FROM offers
        WHERE db_status = 'PUBLISHED'
        GROUP BY bank
        ORDER BY bank
      `),
      pool.query<{ scope: string; count: string; with_geom: string }>(`
        SELECT
          COALESCE(location_scope, 'UNSET') AS scope,
          COUNT(*)::text AS count,
          COUNT(*) FILTER (WHERE geom IS NOT NULL)::text AS with_geom
        FROM offers
        WHERE db_status = 'PUBLISHED'
        GROUP BY COALESCE(location_scope, 'UNSET')
        ORDER BY count DESC
      `),
      // Separate probe — offer_branches may be absent until `npm run migrate`.
      (async () => {
        try {
          const result = await pool.query<{ c: string }>(
            `SELECT COUNT(*)::text AS c FROM offer_branches`
          );
          return result ?? { rows: [{ c: '0' }] };
        } catch {
          return { rows: [{ c: '0' }] };
        }
      })(),
    ]);

    const total = parseInt(summaryRes.rows[0]?.total_offers ?? '0', 10);
    const withGeom = parseInt(summaryRes.rows[0]?.with_geom ?? '0', 10);
    const geocoded = parseInt(summaryRes.rows[0]?.geocoded_offers ?? '0', 10);
    const unresolved = parseInt(summaryRes.rows[0]?.unresolved_offers ?? '0', 10);
    const postgisGeom = parseInt(summaryRes.rows[0]?.postgis_geometries ?? '0', 10);
    const offerBranches = parseInt(branchCountRes.rows[0]?.c ?? '0', 10);
    const coveragePercent = total > 0 ? Math.round((withGeom / total) * 1000) / 10 : 0;

    const byBank = byBankRes.rows.map((r) => {
      const bankTotal = parseInt(r.total, 10);
      const bankWithGeom = parseInt(r.with_geom, 10);
      return {
        bank: r.bank,
        total: bankTotal,
        withGeom: bankWithGeom,
        coveragePercent: bankTotal > 0 ? Math.round((bankWithGeom / bankTotal) * 1000) / 10 : 0,
      };
    });

    const byLocationScope = byScopeRes.rows.map((r) => ({
      scope: r.scope,
      count: parseInt(r.count, 10),
      withGeom: parseInt(r.with_geom, 10),
    }));

    return {
      totalOffers: total,
      offersWithGeom: withGeom,
      offersWithoutGeom: Math.max(0, total - withGeom),
      coveragePercent,
      byBank,
      byLocationScope,
      geocodedOffers: geocoded,
      unresolvedOffers: unresolved,
      postgisGeometries: postgisGeom,
      offerBranches,
      resolvedPercentage: total > 0 ? Math.round((withGeom / total) * 100) : 0,
    };
  }

  /**
   * Update PostGIS geometry for an offer (primary point) and upsert a branch row.
   */
  public async updateOfferGeometry(offerId: string, lat: number, lng: number): Promise<boolean> {
    const res = await pool.query(
      `
      UPDATE offers
      SET
        geom = ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography,
        geo_status = 'resolved',
        updated_at = NOW()
      WHERE id = $3
      RETURNING id
      `,
      [lat, lng, offerId]
    );
    if ((res.rowCount ?? 0) === 0) return false;

    await pool.query(`DELETE FROM offer_branches WHERE offer_id = $1`, [offerId]);
    await pool.query(
      `INSERT INTO offer_branches (offer_id, lat, lng, geom)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography)`,
      [offerId, lat, lng]
    );
    return true;
  }

  /**
   * Backfill missing PostGIS geometries + offer_branches from geo_locations array.
   */
  public async backfillGeometries(): Promise<number> {
    const res = await pool.query(`
      WITH candidates AS (
        SELECT
          o.id AS offer_id,
          COALESCE(loc->>'name', loc->>'branchName') AS branch_name,
          COALESCE(loc->>'address', loc->>'formattedAddress', loc->>'originalAddress') AS branch_address,
          CASE
            WHEN jsonb_typeof(loc) = 'object'
              AND COALESCE(loc->>'lat', loc->>'latitude') ~ '^-?[0-9]{1,3}(\\.[0-9]+)?$'
            THEN COALESCE(loc->>'lat', loc->>'latitude')::double precision
            ELSE NULL
          END AS lat,
          CASE
            WHEN jsonb_typeof(loc) = 'object'
              AND COALESCE(loc->>'lng', loc->>'longitude') ~ '^-?[0-9]{1,3}(\\.[0-9]+)?$'
            THEN COALESCE(loc->>'lng', loc->>'longitude')::double precision
            ELSE NULL
          END AS lng
        FROM offers o
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE
            WHEN o.geo_locations IS NOT NULL AND jsonb_typeof(o.geo_locations) = 'array'
            THEN o.geo_locations ELSE '[]'::jsonb
          END
        ) AS loc
        WHERE (o.location_scope IS NULL OR o.location_scope NOT IN ('ONLINE', 'NATIONWIDE', 'SELECTED_OUTLETS', 'UNRESOLVED'))
          AND COALESCE(loc->>'confirmed', 'true') <> 'false'
          AND COALESCE(loc->>'success', 'true') <> 'false'
          AND COALESCE(loc->>'coordinate_status', loc->>'coordinateStatus', 'VERIFIED') IN ('VERIFIED')
          AND COALESCE(loc->>'participation_status', loc->>'participationStatus', 'SOURCE_VERIFIED')
              NOT IN ('UNCONFIRMED', 'EXCLUDED')
      ),
      valid AS (
        SELECT * FROM candidates
        WHERE lat IS NOT NULL AND lng IS NOT NULL
          AND lat BETWEEN 5.9 AND 10.0
          AND lng BETWEEN 79.5 AND 82.0
          AND NOT (abs(lat - 7.8731) < 0.05 AND abs(lng - 80.7718) < 0.05)
      ),
      inserted AS (
        INSERT INTO offer_branches (offer_id, branch_name, branch_address, lat, lng, geom)
        SELECT
          v.offer_id, v.branch_name, v.branch_address, v.lat, v.lng,
          ST_SetSRID(ST_MakePoint(v.lng, v.lat), 4326)::geography
        FROM valid v
        WHERE NOT EXISTS (
          SELECT 1 FROM offer_branches ob
          WHERE ob.offer_id = v.offer_id
            AND abs(ob.lat - v.lat) < 1e-7
            AND abs(ob.lng - v.lng) < 1e-7
        )
        RETURNING offer_id
      )
      UPDATE offers o
      SET geom = ST_SetSRID(ST_MakePoint(v.lng, v.lat), 4326)::geography,
          updated_at = NOW()
      FROM (
        SELECT DISTINCT ON (offer_id) offer_id, lat, lng
        FROM valid
        ORDER BY offer_id
      ) v
      WHERE o.id = v.offer_id AND o.geom IS NULL
      RETURNING o.id
    `);
    return res.rowCount ?? 0;
  }

  /**
   * List real PostGIS branches from `offer_branches` joined with `offers`.
   */
  public async listBranches(options?: {
    bank?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<{
    items: Array<{
      id: string;
      offer_id: string;
      bank: string;
      offer_title: string;
      merchant_name: string | null;
      db_status: string;
      location_scope: string | null;
      branch_name: string | null;
      branch_address: string | null;
      lat: number;
      lng: number;
      updated_at: string;
    }>;
    total: number;
  }> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    let pIdx = 1;

    if (options?.bank) {
      conditions.push(`o.bank = $${pIdx++}`);
      params.push(options.bank.toLowerCase());
    }
    if (options?.search) {
      conditions.push(
        `(b.branch_name ILIKE $${pIdx} OR b.branch_address ILIKE $${pIdx} OR o.merchant_name ILIKE $${pIdx} OR o.title ILIKE $${pIdx})`
      );
      params.push(`%${options.search}%`);
      pIdx++;
    }

    const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(options?.limit ?? 100, 1), 500);
    const offset = Math.max(options?.offset ?? 0, 0);

    const [rows, countRes] = await Promise.all([
      pool.query(
        `SELECT
          b.id::text AS id,
          b.offer_id::text AS offer_id,
          o.bank,
          o.title AS offer_title,
          COALESCE(o.canonical_merchant, o.merchant_name) AS merchant_name,
          o.db_status,
          o.location_scope,
          b.branch_name,
          b.branch_address,
          b.lat,
          b.lng,
          o.updated_at
        FROM offer_branches b
        INNER JOIN offers o ON o.id = b.offer_id
        ${whereSql}
        ORDER BY o.updated_at DESC, b.id ASC
        LIMIT $${pIdx++}::int OFFSET $${pIdx}::int`,
        [...params, limit, offset]
      ),
      pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM offer_branches b
         INNER JOIN offers o ON o.id = b.offer_id
         ${whereSql}`,
        params
      ),
    ]);

    return {
      items: rows.rows,
      total: parseInt(countRes.rows[0]?.count ?? '0', 10),
    };
  }

  /**
   * Operator location-scope / manual pin override for an offer.
   * Never mutates `raw_offer`. Clears false-precision pins for unpinnable scopes.
   */
  public async updateOfferLocationScope(
    offerId: string,
    input: {
      locationScope: string;
      merchantLocation?: string | null;
      lat?: number | null;
      lng?: number | null;
      branchName?: string | null;
      branchAddress?: string | null;
      clearPins?: boolean;
    }
  ): Promise<{ id: string; location_scope: string; geo_status: string } | null> {
    const scope = input.locationScope.toUpperCase();
    const unpinnable = new Set(['ONLINE', 'NATIONWIDE', 'SELECTED_OUTLETS', 'UNRESOLVED']);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      if (unpinnable.has(scope) || input.clearPins) {
        const geoStatus = scope === 'UNRESOLVED' ? 'unresolved' : 'resolved';
        const res = await client.query<{ id: string; location_scope: string; geo_status: string }>(
          `UPDATE offers
           SET location_scope = $1,
               geo_status = $2,
               geo_locations = '[]'::jsonb,
               geom = NULL,
               merchant_location = CASE WHEN $3::boolean THEN $4 ELSE merchant_location END,
               updated_at = NOW()
           WHERE id::text = $5 OR unique_id = $5
           RETURNING id, location_scope, geo_status`,
          [
            scope,
            geoStatus,
            input.merchantLocation !== undefined,
            input.merchantLocation ?? null,
            offerId,
          ]
        );
        if (res.rows.length === 0) {
          await client.query('ROLLBACK');
          return null;
        }
        await client.query(`DELETE FROM offer_branches WHERE offer_id = $1`, [res.rows[0].id]);
        await client.query('COMMIT');
        return res.rows[0];
      }

      // Physical scope with optional manual pin
      if (typeof input.lat === 'number' && typeof input.lng === 'number' && Number.isFinite(input.lat) && Number.isFinite(input.lng)) {
        const geoEntry = [
          {
            latitude: input.lat,
            longitude: input.lng,
            branchName: input.branchName || input.merchantLocation || 'Verified branch',
            formattedAddress: input.branchAddress || input.merchantLocation || null,
            source: 'operator_manual',
            confirmed: true,
            coordinateStatus: 'VERIFIED',
          },
        ];
        const res = await client.query<{ id: string; location_scope: string; geo_status: string }>(
          `UPDATE offers
           SET location_scope = $1,
               geo_status = 'resolved',
               geo_locations = $2::jsonb,
               geom = ST_SetSRID(ST_MakePoint($4, $3), 4326)::geography,
               merchant_location = CASE WHEN $5::boolean THEN $6 ELSE merchant_location END,
               updated_at = NOW()
           WHERE id::text = $7 OR unique_id = $7
           RETURNING id, location_scope, geo_status`,
          [
            scope,
            JSON.stringify(geoEntry),
            input.lat,
            input.lng,
            input.merchantLocation !== undefined,
            input.merchantLocation ?? null,
            offerId,
          ]
        );
        if (res.rows.length === 0) {
          await client.query('ROLLBACK');
          return null;
        }
        const id = res.rows[0].id;
        await client.query(`DELETE FROM offer_branches WHERE offer_id = $1`, [id]);
        await client.query(
          `INSERT INTO offer_branches (offer_id, branch_name, branch_address, lat, lng, geom)
           VALUES ($1, $2, $3, $4, $5, ST_SetSRID(ST_MakePoint($5, $4), 4326)::geography)`,
          [id, input.branchName || null, input.branchAddress || input.merchantLocation || null, input.lat, input.lng]
        );
        await client.query('COMMIT');
        return res.rows[0];
      }

      // Physical scope update without coordinates
      const res = await client.query<{ id: string; location_scope: string; geo_status: string }>(
        `UPDATE offers
         SET location_scope = $1,
             merchant_location = CASE WHEN $2::boolean THEN $3 ELSE merchant_location END,
             updated_at = NOW()
         WHERE id::text = $4 OR unique_id = $4
         RETURNING id, location_scope, geo_status`,
        [
          scope,
          input.merchantLocation !== undefined,
          input.merchantLocation ?? null,
          offerId,
        ]
      );
      if (res.rows.length === 0) {
        await client.query('ROLLBACK');
        return null;
      }
      await client.query('COMMIT');
      return res.rows[0];
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }
}

export const geoRepository = new GeoRepository();

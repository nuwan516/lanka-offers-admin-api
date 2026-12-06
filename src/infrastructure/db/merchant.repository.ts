import { pool } from './db-client';
import { normalizeMerchantKey, slugifyMerchantName } from '@/domain/merchant-identity';
import { CANONICAL_MERCHANT_CATALOG } from '@/domain/merchant-canonicalizer';

export type MerchantStatus = 'DRAFT' | 'ACTIVE' | 'HIDDEN' | 'MERGED';
export type MerchantAliasSource = 'CATALOG' | 'SCRAPE' | 'MANUAL' | 'USER_CLAIM';

export interface MerchantRow {
  id: string;
  slug: string;
  display_name: string;
  status: MerchantStatus;
  logo_url: string | null;
  logo_storage_key: string | null;
  created_at: string;
  updated_at: string;
  offer_count?: number;
  bank_count?: number;
  aliases?: MerchantAliasRow[];
}

export interface MerchantAliasRow {
  id: string;
  merchant_id: string;
  alias: string;
  source: MerchantAliasSource;
  created_at: string;
}

export interface UnlinkedMerchantName {
  name: string;
  offer_count: number;
  bank_count: number;
  sample_banks: string[];
}

export interface BankLogoRow {
  code: string;
  name: string;
  logo_url: string | null;
  logo_storage_key: string | null;
  created_at: string;
  updated_at: string;
}

async function uniqueSlug(base: string, excludeId?: string): Promise<string> {
  let candidate = base;
  let n = 2;
  for (;;) {
    const existing = await pool.query<{ id: string }>(
      `SELECT id FROM merchants WHERE slug = $1 ${excludeId ? 'AND id <> $2' : ''} LIMIT 1`,
      excludeId ? [candidate, excludeId] : [candidate],
    );
    if (existing.rows.length === 0) return candidate;
    candidate = `${base}-${n++}`.slice(0, 80);
  }
}

export class MerchantRepository {
  async list(options: {
    status?: MerchantStatus;
    q?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<{ items: MerchantRow[]; total: number }> {
    const limit = Math.min(options.limit ?? 100, 500);
    const offset = options.offset ?? 0;
    const conditions: string[] = [];
    const params: unknown[] = [];
    let i = 1;
    if (options.status) {
      conditions.push(`m.status = $${i++}`);
      params.push(options.status);
    }
    if (options.q?.trim()) {
      conditions.push(
        `(m.display_name ILIKE $${i} OR m.slug ILIKE $${i} OR EXISTS (
           SELECT 1 FROM merchant_aliases a WHERE a.merchant_id = m.id AND a.alias ILIKE $${i}
         ))`,
      );
      params.push(`%${options.q.trim()}%`);
      i++;
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRes = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM merchants m ${where}`,
      params,
    );
    const listParams = [...params, limit, offset];
    const result = await pool.query<MerchantRow>(
      `SELECT m.*,
              COALESCE(o.offer_count, 0)::int AS offer_count,
              COALESCE(o.bank_count, 0)::int AS bank_count
       FROM merchants m
       LEFT JOIN (
         SELECT merchant_id,
                COUNT(*)::int AS offer_count,
                COUNT(DISTINCT bank)::int AS bank_count
         FROM offers
         WHERE merchant_id IS NOT NULL AND db_status = 'PUBLISHED'
         GROUP BY merchant_id
       ) o ON o.merchant_id = m.id
       ${where}
       ORDER BY m.display_name ASC
       LIMIT $${i++} OFFSET $${i}`,
      listParams,
    );
    return { items: result.rows, total: parseInt(countRes.rows[0]?.count ?? '0', 10) };
  }

  async getById(id: string): Promise<MerchantRow | null> {
    const result = await pool.query<MerchantRow>(
      `SELECT m.*,
              COALESCE(o.offer_count, 0)::int AS offer_count,
              COALESCE(o.bank_count, 0)::int AS bank_count
       FROM merchants m
       LEFT JOIN (
         SELECT merchant_id,
                COUNT(*)::int AS offer_count,
                COUNT(DISTINCT bank)::int AS bank_count
         FROM offers
         WHERE merchant_id IS NOT NULL
         GROUP BY merchant_id
       ) o ON o.merchant_id = m.id
       WHERE m.id = $1`,
      [id],
    );
    const row = result.rows[0];
    if (!row) return null;
    const aliases = await pool.query<MerchantAliasRow>(
      `SELECT * FROM merchant_aliases WHERE merchant_id = $1 ORDER BY alias`,
      [id],
    );
    return { ...row, aliases: aliases.rows };
  }

  async create(input: {
    display_name: string;
    status?: MerchantStatus;
    slug?: string;
  }): Promise<MerchantRow> {
    const display = input.display_name.trim();
    if (!display) throw new Error('display_name is required');
    const slug = await uniqueSlug(input.slug?.trim() || slugifyMerchantName(display));
    const status = input.status ?? 'DRAFT';
    const result = await pool.query<MerchantRow>(
      `INSERT INTO merchants (slug, display_name, status)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [slug, display, status],
    );
    const merchant = result.rows[0];
    await this.addAlias(merchant.id, display, 'MANUAL');
    return (await this.getById(merchant.id))!;
  }

  async update(
    id: string,
    patch: Partial<{ display_name: string; status: MerchantStatus; slug: string; logo_url: string | null; logo_storage_key: string | null }>,
  ): Promise<MerchantRow | null> {
    const current = await this.getById(id);
    if (!current) return null;
    const display_name = patch.display_name?.trim() ?? current.display_name;
    const status = patch.status ?? current.status;
    let slug = current.slug;
    if (patch.slug?.trim()) {
      slug = await uniqueSlug(slugifyMerchantName(patch.slug), id);
    } else if (patch.display_name?.trim() && patch.display_name.trim() !== current.display_name) {
      slug = await uniqueSlug(slugifyMerchantName(display_name), id);
    }
    const logo_url = patch.logo_url !== undefined ? patch.logo_url : current.logo_url;
    const logo_storage_key =
      patch.logo_storage_key !== undefined ? patch.logo_storage_key : current.logo_storage_key;
    await pool.query(
      `UPDATE merchants
       SET display_name = $2, status = $3, slug = $4,
           logo_url = $5, logo_storage_key = $6, updated_at = NOW()
       WHERE id = $1`,
      [id, display_name, status, slug, logo_url, logo_storage_key],
    );
    return this.getById(id);
  }

  async addAlias(merchantId: string, alias: string, source: MerchantAliasSource): Promise<MerchantAliasRow> {
    const trimmed = alias.trim();
    if (!trimmed) throw new Error('alias is required');
    const result = await pool.query<MerchantAliasRow>(
      `INSERT INTO merchant_aliases (merchant_id, alias, source)
       VALUES ($1, $2, $3)
       ON CONFLICT (alias) DO UPDATE
         SET merchant_id = EXCLUDED.merchant_id,
             source = EXCLUDED.source
       RETURNING *`,
      [merchantId, trimmed, source],
    );
    await pool.query(`UPDATE merchants SET updated_at = NOW() WHERE id = $1`, [merchantId]);
    return result.rows[0];
  }

  async removeAlias(merchantId: string, aliasId: string): Promise<boolean> {
    const result = await pool.query(
      `DELETE FROM merchant_aliases WHERE id = $1 AND merchant_id = $2`,
      [aliasId, merchantId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async listUnlinked(limit = 100): Promise<UnlinkedMerchantName[]> {
    const result = await pool.query<UnlinkedMerchantName>(
      `SELECT
         COALESCE(canonical_merchant, merchant_name) AS name,
         COUNT(*)::int AS offer_count,
         COUNT(DISTINCT bank)::int AS bank_count,
         ARRAY_AGG(DISTINCT bank ORDER BY bank) AS sample_banks
       FROM offers
       WHERE merchant_id IS NULL
         AND db_status = 'PUBLISHED'
         AND COALESCE(canonical_merchant, merchant_name) IS NOT NULL
         AND TRIM(COALESCE(canonical_merchant, merchant_name)) <> ''
       GROUP BY 1
       ORDER BY offer_count DESC, name ASC
       LIMIT $1`,
      [limit],
    );
    return result.rows;
  }

  /**
   * Conservative link:
   * 1) exact alias / display_name (case-insensitive)
   * 2) normalized key match only when exactly one merchant matches
   */
  async resolveMerchantIdForName(name: string | null | undefined): Promise<string | null> {
    const raw = name?.trim();
    if (!raw) return null;

    const exact = await pool.query<{ id: string }>(
      `SELECT m.id
       FROM merchants m
       LEFT JOIN merchant_aliases a ON a.merchant_id = m.id
       WHERE m.status IN ('DRAFT', 'ACTIVE')
         AND (
           LOWER(m.display_name) = LOWER($1)
           OR LOWER(a.alias) = LOWER($1)
         )
       LIMIT 2`,
      [raw],
    );
    if (exact.rows.length === 1) return exact.rows[0].id;
    if (exact.rows.length > 1) return null;

    const key = normalizeMerchantKey(raw);
    if (!key) return null;
    const all = await pool.query<{ id: string; display_name: string; alias: string | null }>(
      `SELECT m.id, m.display_name, a.alias
       FROM merchants m
       LEFT JOIN merchant_aliases a ON a.merchant_id = m.id
       WHERE m.status IN ('DRAFT', 'ACTIVE')`,
    );
    const hits = new Set<string>();
    for (const row of all.rows) {
      if (normalizeMerchantKey(row.display_name) === key) hits.add(row.id);
      if (row.alias && normalizeMerchantKey(row.alias) === key) hits.add(row.id);
    }
    if (hits.size === 1) return [...hits][0];
    return null;
  }

  async linkOffersByRules(options: { dryRun?: boolean } = {}): Promise<{
    linked: number;
    skipped: number;
    ambiguous: number;
  }> {
    const unlinked = await pool.query<{ id: string; merchant_name: string | null; canonical_merchant: string | null }>(
      `SELECT id, merchant_name, canonical_merchant
       FROM offers
       WHERE merchant_id IS NULL
         AND COALESCE(canonical_merchant, merchant_name) IS NOT NULL`,
    );
    let linked = 0;
    let skipped = 0;
    let ambiguous = 0;
    for (const row of unlinked.rows) {
      const candidates = [row.canonical_merchant, row.merchant_name].filter(Boolean) as string[];
      let merchantId: string | null = null;
      for (const name of candidates) {
        const id = await this.resolveMerchantIdForName(name);
        if (id) {
          merchantId = id;
          break;
        }
      }
      if (!merchantId) {
        skipped++;
        continue;
      }
      // Ambiguity already returns null from resolve; count only unique misses above.
      if (!options.dryRun) {
        await pool.query(`UPDATE offers SET merchant_id = $2, updated_at = NOW() WHERE id = $1 AND merchant_id IS NULL`, [
          row.id,
          merchantId,
        ]);
      }
      linked++;
    }
    return { linked, skipped, ambiguous };
  }

  async linkOfferIds(merchantId: string, offerIds: string[]): Promise<number> {
    if (!offerIds.length) return 0;
    const result = await pool.query(
      `UPDATE offers
       SET merchant_id = $1, updated_at = NOW()
       WHERE id = ANY($2::uuid[])`,
      [merchantId, offerIds],
    );
    return result.rowCount ?? 0;
  }

  async seedFromCatalogAndPublishedNames(): Promise<{
    catalogMerchants: number;
    draftFromNames: number;
    aliasesAdded: number;
  }> {
    let catalogMerchants = 0;
    let aliasesAdded = 0;

    for (const entry of CANONICAL_MERCHANT_CATALOG) {
      const existing = await this.resolveMerchantIdForName(entry.canonicalName);
      let merchantId = existing;
      if (!merchantId) {
        const created = await this.create({
          display_name: entry.canonicalName,
          status: 'ACTIVE',
        });
        merchantId = created.id;
        catalogMerchants++;
      } else {
        await this.update(merchantId, { status: 'ACTIVE' });
      }
      const names = [entry.canonicalName, ...entry.aliases];
      for (const alias of names) {
        try {
          await this.addAlias(merchantId, alias, 'CATALOG');
          aliasesAdded++;
        } catch {
          // unique conflict owned by another merchant — leave for manual review
        }
      }
    }

    const published = await pool.query<{ name: string }>(
      `SELECT DISTINCT COALESCE(canonical_merchant, merchant_name) AS name
       FROM offers
       WHERE db_status = 'PUBLISHED'
         AND COALESCE(canonical_merchant, merchant_name) IS NOT NULL
         AND TRIM(COALESCE(canonical_merchant, merchant_name)) <> ''`,
    );
    let draftFromNames = 0;
    for (const row of published.rows) {
      const name = row.name.trim();
      if (!name) continue;
      const existing = await this.resolveMerchantIdForName(name);
      if (existing) continue;
      await this.create({ display_name: name, status: 'DRAFT' });
      draftFromNames++;
    }

    return { catalogMerchants, draftFromNames, aliasesAdded };
  }

  async listBanks(): Promise<BankLogoRow[]> {
    const result = await pool.query<BankLogoRow>(`SELECT * FROM banks ORDER BY code`);
    return result.rows;
  }

  async updateBankLogo(
    code: string,
    logo: { logo_url: string | null; logo_storage_key?: string | null },
  ): Promise<BankLogoRow | null> {
    const result = await pool.query<BankLogoRow>(
      `UPDATE banks
       SET logo_url = $2,
           logo_storage_key = COALESCE($3, logo_storage_key),
           updated_at = NOW()
       WHERE code = $1
       RETURNING *`,
      [code.toLowerCase(), logo.logo_url, logo.logo_storage_key ?? null],
    );
    return result.rows[0] ?? null;
  }
}

export const merchantRepository = new MerchantRepository();

#!/usr/bin/env ts-node
/**
 * Applies numbered SQL migrations under ./migrations in order.
 * Uses the unpooled direct connection (required for DDL).
 *
 * Usage:
 *   npx ts-node -r tsconfig-paths/register src/infrastructure/db/migrate.ts
 *
 * Never point this at Neon main without explicit approval.
 * Prefer a Neon branch for rewrite cutover rehearsal.
 */

import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';
import { Pool } from 'pg';

const MIGRATION_FILES = [
  '001_schema_migrations.sql',
  '002_legacy_quarantine.sql',
  '003_rewrite_core.sql',
  '004_offer_branches_postgis.sql',
  '005_enum_checks.sql',
  '006_legacy_cutover_helpers.sql',
  '007_consumer_engagement.sql',
  '008_push_notifications.sql',
  '009_site_effects.sql',
  '010_merchants.sql',
  '011_hero_banner_types.sql',
] as const;

export async function applyNumberedMigrations(pool: Pool): Promise<string[]> {
  const migrationsDir = path.join(__dirname, 'migrations');
  const applied: string[] = [];

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version     TEXT PRIMARY KEY,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  for (const file of MIGRATION_FILES) {
    const version = file.replace(/\.sql$/, '');
    const existing = await pool.query<{ version: string }>(
      `SELECT version FROM schema_migrations WHERE version = $1`,
      [version]
    );
    if (existing.rows.length > 0) {
      console.log(`skip ${version} (already applied)`);
      continue;
    }

    const sqlPath = path.join(migrationsDir, file);
    const sql = fs.readFileSync(sqlPath, 'utf8');
    console.log(`apply ${version}…`);
    await pool.query('BEGIN');
    try {
      await pool.query(sql);
      await pool.query(`INSERT INTO schema_migrations (version) VALUES ($1)`, [version]);
      await pool.query('COMMIT');
      applied.push(version);
      console.log(`ok   ${version}`);
    } catch (err) {
      await pool.query('ROLLBACK');
      throw err;
    }
  }

  return applied;
}

async function main() {
  const connStr = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!connStr) throw new Error('DATABASE_URL is not set');

  const pool = new Pool({ connectionString: connStr });
  try {
    console.log('Running numbered migrations…');
    const applied = await applyNumberedMigrations(pool);
    console.log(
      applied.length === 0
        ? 'No new migrations.'
        : `Applied: ${applied.join(', ')}`
    );
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Migration failed:', err.message);
    process.exit(1);
  });
}

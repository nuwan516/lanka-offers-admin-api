import 'dotenv/config';
import { Pool } from 'pg';

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const tables = await pool.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = ANY($1::text[])
     ORDER BY 1`,
    [['offers', 'offer_branches', 'consumer_banners', 'submit_offer_prompt_config']],
  );
  console.log('tables', tables.rows.map((r) => r.table_name));
  const prompt = await pool.query(`SELECT COUNT(*)::int AS n FROM submit_offer_prompt_config`);
  console.log('submit_offer_prompt_config_rows', prompt.rows[0].n);
  const mig = await pool.query(`SELECT version FROM schema_migrations ORDER BY version`);
  console.log('migrations', mig.rows.map((r) => r.version));
  await pool.end();
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

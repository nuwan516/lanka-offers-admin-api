/**
 * One-shot: run CREATE IF NOT EXISTS startup DDL (rules, leases, parser rules, etc.)
 * without changing AUTO_MIGRATE in .env permanently.
 *
 * Usage (rewrite/dev branch only — never production Neon without approval):
 *   npx ts-node -r tsconfig-paths/register scripts/ensure-startup-ddl.ts
 */
import 'dotenv/config';

async function main(): Promise<void> {
  process.env.AUTO_MIGRATE = 'true';
  const { initDatabaseSchemas } = await import('../src/infrastructure/db/db-init');
  await initDatabaseSchemas();
  console.log('STARTUP_DDL_OK');
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

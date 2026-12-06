import * as fs from 'fs';
import * as path from 'path';
import { CANONICAL_MERCHANT_CATALOG } from '../src/domain/merchant-canonicalizer';
import { slugifyMerchantName } from '../src/domain/merchant-identity';

function q(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

const lines: string[] = ['BEGIN;'];
for (const entry of CANONICAL_MERCHANT_CATALOG) {
  const slug = slugifyMerchantName(entry.canonicalName);
  lines.push(
    `INSERT INTO merchants (slug, display_name, status) VALUES (${q(slug)}, ${q(entry.canonicalName)}, 'ACTIVE')
     ON CONFLICT (slug) DO UPDATE SET display_name = EXCLUDED.display_name, status = 'ACTIVE', updated_at = NOW();`,
  );
  const names = [entry.canonicalName, ...entry.aliases];
  for (const alias of names) {
    lines.push(
      `INSERT INTO merchant_aliases (merchant_id, alias, source)
       SELECT id, ${q(alias)}, 'CATALOG' FROM merchants WHERE slug = ${q(slug)}
       ON CONFLICT (alias) DO UPDATE SET merchant_id = EXCLUDED.merchant_id, source = 'CATALOG';`,
    );
  }
}

lines.push(`
UPDATE offers o
SET merchant_id = m.id, updated_at = NOW()
FROM merchants m
WHERE o.merchant_id IS NULL
  AND (
    LOWER(COALESCE(o.canonical_merchant, '')) = LOWER(m.display_name)
    OR LOWER(COALESCE(o.merchant_name, '')) = LOWER(m.display_name)
  );
`);

lines.push(`
UPDATE offers o
SET merchant_id = a.merchant_id, updated_at = NOW()
FROM merchant_aliases a
WHERE o.merchant_id IS NULL
  AND (
    LOWER(COALESCE(o.canonical_merchant, '')) = LOWER(a.alias)
    OR LOWER(COALESCE(o.merchant_name, '')) = LOWER(a.alias)
  );
`);

lines.push('COMMIT;');

const out = path.join(__dirname, '_seed_merchants_tmp.sql');
fs.writeFileSync(out, lines.join('\n'));
console.log(`wrote ${out} (${lines.length} chunks)`);

/**
 * Seed merchants from canonical catalog + published names, link offers,
 * and attach bank logos (download → engagement image storage).
 *
 * Usage:
 *   npx ts-node -r tsconfig-paths/register scripts/seed-merchants-and-bank-logos.ts
 *   npx ts-node -r tsconfig-paths/register scripts/seed-merchants-and-bank-logos.ts --skip-logos
 */
import 'dotenv/config';
import { pool, closePool } from '../src/infrastructure/db/db-client';
import { merchantRepository } from '../src/infrastructure/db/merchant.repository';
import { uploadEngagementImage } from '../src/application/engagement';

/** Clearbit logo API is dead — prefer Google/DuckDuckGo favicons, then upload. */
const BANK_LOGO_SOURCES: Record<string, string[]> = {
  hnb: [
    'https://www.google.com/s2/favicons?sz=128&domain_url=https://hnb.lk',
  ],
  boc: [
    'https://www.google.com/s2/favicons?sz=128&domain_url=https://boc.lk',
  ],
  peoples: [
    'https://icons.duckduckgo.com/ip3/www.peoplesbank.lk.ico',
    'https://www.google.com/s2/favicons?sz=128&domain_url=https://peoplesbank.lk',
  ],
  nsb: [
    'https://www.google.com/s2/favicons?sz=128&domain_url=https://nsb.lk',
  ],
  sampath: [
    'https://www.google.com/s2/favicons?sz=128&domain_url=https://sampath.lk',
  ],
  seylan: [
    'https://www.google.com/s2/favicons?sz=128&domain_url=https://seylan.lk',
  ],
  ndb: [
    'https://www.google.com/s2/favicons?sz=128&domain_url=https://www.ndbbank.com',
  ],
  dfcc: [
    'https://www.google.com/s2/favicons?sz=128&domain_url=https://dfcc.lk',
  ],
  pabc: [
    'https://www.google.com/s2/favicons?sz=128&domain_url=https://pabcbank.com',
  ],
  combank: [
    'https://www.google.com/s2/favicons?sz=128&domain_url=https://www.combank.net',
  ],
};

function sniffContentType(buf: Buffer, fallback: string): string {
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x47 && buf[1] === 0x49) return 'image/gif';
  if (buf.slice(0, 4).toString() === 'RIFF') return 'image/webp';
  if (buf.slice(0, 5).toString().includes('<?xml') || buf.slice(0, 4).toString().includes('<svg')) {
    return 'image/png'; // storage rejects svg — skip later
  }
  return fallback;
}

async function downloadImage(url: string): Promise<{ buffer: Buffer; contentType: string } | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'LankaOffersBot/1.0 (bank logo seed)' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 64 || buf.length > 5 * 1024 * 1024) return null;
    const headerType = (res.headers.get('content-type') || '').split(';')[0].trim();
    const contentType = sniffContentType(buf, headerType || 'image/png');
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(contentType)) return null;
    return { buffer: buf, contentType };
  } catch {
    return null;
  }
}

async function seedBankLogos(): Promise<void> {
  const force = process.argv.includes('--force-logos');
  const banks = await merchantRepository.listBanks();
  for (const bank of banks) {
    const isDeadClearbit = !!bank.logo_url && /clearbit\.com/i.test(bank.logo_url);
    if (bank.logo_url && !force && !isDeadClearbit) {
      console.log(`[bank-logo] skip ${bank.code} (already set)`);
      continue;
    }
    if (isDeadClearbit) {
      console.log(`[bank-logo] replace dead Clearbit URL for ${bank.code}`);
    }
    const urls = BANK_LOGO_SOURCES[bank.code] ?? [];
    let uploaded = false;
    for (const url of urls) {
      const img = await downloadImage(url);
      if (!img) continue;
      try {
        const result = await uploadEngagementImage({
          folder: 'banks',
          buffer: img.buffer,
          contentType: img.contentType,
          originalName: `${bank.code}-logo`,
        });
        await merchantRepository.updateBankLogo(bank.code, {
          logo_url: result.imageUrl,
          logo_storage_key: result.path,
        });
        console.log(`[bank-logo] ${bank.code} ← ${url}`);
        uploaded = true;
        break;
      } catch (err) {
        console.warn(`[bank-logo] upload failed for ${bank.code}:`, err instanceof Error ? err.message : err);
      }
    }
    if (!uploaded) console.warn(`[bank-logo] no logo for ${bank.code}`);
  }
}

async function main(): Promise<void> {
  const skipLogos = process.argv.includes('--skip-logos');
  console.log('[seed] merchants from catalog + published names…');
  const seeded = await merchantRepository.seedFromCatalogAndPublishedNames();
  console.log('[seed]', seeded);

  console.log('[seed] linking offers by conservative rules…');
  const linked = await merchantRepository.linkOffersByRules({ dryRun: false });
  console.log('[seed] link', linked);

  if (!skipLogos) {
    console.log('[seed] bank logos…');
    await seedBankLogos();
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

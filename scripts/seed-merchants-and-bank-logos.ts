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

/** Prefer Wikimedia / official CDN where available; Clearbit as fallback. */
const BANK_LOGO_SOURCES: Record<string, string[]> = {
  hnb: [
    'https://logo.clearbit.com/hnb.lk',
    'https://www.google.com/s2/favicons?domain=hnb.lk&sz=128',
  ],
  boc: [
    'https://logo.clearbit.com/boc.lk',
    'https://www.google.com/s2/favicons?domain=boc.lk&sz=128',
  ],
  peoples: [
    'https://logo.clearbit.com/peoplesbank.lk',
    'https://www.google.com/s2/favicons?domain=peoplesbank.lk&sz=128',
  ],
  nsb: [
    'https://logo.clearbit.com/nsb.lk',
    'https://www.google.com/s2/favicons?domain=nsb.lk&sz=128',
  ],
  sampath: [
    'https://logo.clearbit.com/sampath.lk',
    'https://www.google.com/s2/favicons?domain=sampath.lk&sz=128',
  ],
  seylan: [
    'https://logo.clearbit.com/seylan.lk',
    'https://www.google.com/s2/favicons?domain=seylan.lk&sz=128',
  ],
  ndb: [
    'https://logo.clearbit.com/ndbbank.com',
    'https://www.google.com/s2/favicons?domain=ndbbank.com&sz=128',
  ],
  dfcc: [
    'https://logo.clearbit.com/dfcc.lk',
    'https://www.google.com/s2/favicons?domain=dfcc.lk&sz=128',
  ],
  pabc: [
    'https://logo.clearbit.com/pabcbank.com',
    'https://www.google.com/s2/favicons?domain=pabcbank.com&sz=128',
  ],
  combank: [
    'https://logo.clearbit.com/combank.lk',
    'https://www.google.com/s2/favicons?domain=combank.lk&sz=128',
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
  const banks = await merchantRepository.listBanks();
  for (const bank of banks) {
    if (bank.logo_url) {
      console.log(`[bank-logo] skip ${bank.code} (already set)`);
      continue;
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

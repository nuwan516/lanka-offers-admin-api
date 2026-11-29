/**
 * Stage 1 e2e: pick clean staged offers, APPROVE+PUBLISH via workflow,
 * verify public visibility + engagement defaults. Uses process.env.DATABASE_URL
 * (must already point at the safe e2e branch — never production).
 */
import 'dotenv/config';
import { pool, closePool } from '@/infrastructure/db/db-client';
import { transitionOffer } from '@/infrastructure/db/offer-workflow-repository';
import { upsertOffer } from '@/infrastructure/db/offer-repository';
import { consumerEngagementRepository } from '@/infrastructure/db/consumer-engagement.repository';
import {
  evaluateSubmitOfferPrompt,
  toPublicBanner,
} from '@/domain/consumer-engagement';
import type { Offer } from '@/domain/offers';
import * as fs from 'fs';
import * as path from 'path';

async function main() {
  const host = process.env.DATABASE_URL?.match(/@([^/]+)/)?.[1] ?? 'unknown';
  if (/weathered-forest/i.test(host) || /silent-breeze/i.test(host)) {
    throw new Error(`Refusing to run e2e against suspected production host: ${host}`);
  }
  console.log('e2e db host', host);

  const counts = await pool.query<{ bank: string; n: string; status: string }>(
    `SELECT bank, db_status AS status, COUNT(*)::text AS n
     FROM offers GROUP BY bank, db_status ORDER BY bank, db_status`,
  );
  console.log('counts', counts.rows);

  // Immutability: re-upsert one BOC offer with a mutated title; raw_offer must stay.
  const boc = await pool.query<{ id: string; unique_id: string; raw_offer: Offer; title: string }>(
    `SELECT id, unique_id, raw_offer, title FROM offers WHERE bank='boc' LIMIT 1`,
  );
  if (boc.rows[0]) {
    const row = boc.rows[0];
    const rawBefore = JSON.stringify(row.raw_offer);
    const mutated = {
      ...(row.raw_offer as Offer),
      title: `${row.title} [MUTATED-SHOULD-NOT-WRITE-RAW]`,
    };
    await upsertOffer(mutated, '00000000-0000-0000-0000-0000000000e2', {
      lifecycleStatus: 'REVIEW_REQUIRED',
    });
    const after = await pool.query<{ raw_offer: Offer; title: string; manual_override: unknown }>(
      `SELECT raw_offer, title, manual_override FROM offers WHERE id=$1`,
      [row.id],
    );
    const rawUnchanged = JSON.stringify(after.rows[0].raw_offer) === rawBefore;
    console.log('raw_offer_immutable', rawUnchanged);
    console.log('title_after_upsert', after.rows[0].title);
  }

  // Pick up to 3 unexpired REVIEW_REQUIRED offers with future/null valid_to
  const candidates = await pool.query<{ id: string; unique_id: string; bank: string; title: string }>(
    `SELECT id, unique_id, bank, title
     FROM offers
     WHERE db_status = 'REVIEW_REQUIRED'
       AND (valid_to IS NULL OR valid_to >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Colombo')::date)
     ORDER BY bank, updated_at DESC
     LIMIT 3`,
  );
  console.log('publish_candidates', candidates.rows.map((r) => ({ id: r.id, bank: r.bank, title: r.title?.slice(0, 60) })));

  const published: string[] = [];
  for (const c of candidates.rows) {
    await transitionOffer(c.id, 'APPROVE', 'e2e-operator', 'stage1 e2e approve');
    await transitionOffer(c.id, 'PUBLISH', 'e2e-operator', 'stage1 e2e publish');
    published.push(c.id);
  }
  console.log('published_ids', published);

  const publicRows = await pool.query(
    `SELECT unique_id, bank, db_status, valid_to,
            (raw_offer IS NOT NULL) AS has_raw_in_db
     FROM offers
     WHERE db_status = 'PUBLISHED'
       AND (valid_to IS NULL OR valid_to >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Colombo')::date)`,
  );
  console.log('public_visible_count', publicRows.rows.length);

  const banners = await consumerEngagementRepository.listActivePublicBanners();
  const promptCfg = await consumerEngagementRepository.getSubmitOfferPromptConfig();
  const publishedCount = await consumerEngagementRepository.countPublishedUnexpiredOffers();
  const prompt = evaluateSubmitOfferPrompt(promptCfg, publishedCount);
  console.log('engagement', {
    banners: banners.map(toPublicBanner),
    prompt,
  });

  const out = {
    host,
    published,
    publicVisibleCount: publicRows.rows.length,
    publicSample: publicRows.rows.slice(0, 5),
    engagement: { bannerCount: banners.length, prompt },
  };
  const outPath = path.resolve(__dirname, '../../reports/pipeline-functional-test/e2e-publish-verify.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.log('wrote', outPath);
  await closePool();
}

main().catch(async (e) => {
  console.error(e);
  try { await closePool(); } catch { /* ignore */ }
  process.exit(1);
});

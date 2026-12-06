/**
 * Backfill HNB (and any www.hnb.lk) image URLs + description/terms from rawHtml.
 *
 * Root causes:
 * 1) Thumbs were absolutized to www.hnb.lk (SPA HTML) instead of assets.hnb.lk/atdi (JPEGs).
 * 2) specialConditions / generalTerms were never extracted → empty `terms` on consumers.
 *
 * Usage:
 *   npx ts-node -r tsconfig-paths/register scripts/backfill-hnb-images-and-terms.ts
 *   npx ts-node -r tsconfig-paths/register scripts/backfill-hnb-images-and-terms.ts --acquire
 *   npx ts-node -r tsconfig-paths/register scripts/backfill-hnb-images-and-terms.ts --wire-verified
 */
import 'dotenv/config';
import { pool, closePool } from '../src/infrastructure/db/db-client';
import { absolutizeHnbImageUrl, parseHNBDetail } from '../src/banks/hnb/hnb-parser';
import { ImageAcquisitionService } from '../src/infrastructure/images/image-acquisition.service';

interface OfferRow {
  id: string;
  unique_id: string;
  title: string;
  category: string | null;
  card_type: string | null;
  image_url: string | null;
  description: string | null;
  terms: string | null;
  merchant_location: string | null;
  raw_offer: Record<string, unknown> | null;
  pending_candidate: Record<string, unknown> | null;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function termsFromOffer(offer: {
  specialConditions?: string[];
  generalTerms?: string[];
}): string | null {
  const parts = [
    ...(offer.specialConditions ?? []),
    ...(offer.generalTerms ?? []),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join('\n') : null;
}

function rewriteImageJson(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  const clone = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  const rewriteUrl = (node: Record<string, unknown> | null | undefined) => {
    if (!node || typeof node.url !== 'string') return;
    node.url = absolutizeHnbImageUrl(node.url);
  };
  const images = clone.images as Record<string, unknown> | undefined;
  if (images) {
    rewriteUrl(images.logo as Record<string, unknown>);
    for (const item of (images.images as Array<Record<string, unknown>>) ?? []) rewriteUrl(item);
    for (const item of (images.gallery as Array<Record<string, unknown>>) ?? []) rewriteUrl(item);
  }
  rewriteUrl(clone.images as Record<string, unknown>);
  return clone;
}

async function main(): Promise<void> {
  const acquire = process.argv.includes('--acquire');
  const wireVerified = process.argv.includes('--wire-verified');

  if (wireVerified) {
    // Persist storage metadata, but keep consumer image_url on the bank CDN
    // until IMAGE_STORAGE_DIR is shared with backend-api (otherwise /api/images 404s).
    const wired = await pool.query(`
      UPDATE offers
      SET
        image_storage_key = raw_offer->'verifiedImage'->>'storageKey',
        image_source_url = COALESCE(raw_offer->'verifiedImage'->>'sourceUrl', image_source_url),
        image_content_hash = COALESCE(raw_offer->'verifiedImage'->>'contentHash', image_content_hash),
        image_mime_type = COALESCE(raw_offer->'verifiedImage'->>'mimeType', image_mime_type),
        image_size_bytes = COALESCE((raw_offer->'verifiedImage'->>'sizeBytes')::int, image_size_bytes),
        image_url = COALESCE(
          NULLIF(raw_offer->'verifiedImage'->>'sourceUrl', ''),
          NULLIF(image_source_url, ''),
          image_url
        ),
        updated_at = NOW()
      WHERE db_status = 'PUBLISHED'
        AND image_storage_key IS NULL
        AND raw_offer->'verifiedImage'->>'storageKey' IS NOT NULL
      RETURNING unique_id
    `);
    console.log(`[wire-verified] stored keys for ${wired.rowCount} offers (CDN image_url kept for consumers)`);
  }

  const result = await pool.query<OfferRow>(`
    SELECT id, unique_id, title, category, card_type, image_url,
           description, terms, merchant_location, raw_offer, pending_candidate
    FROM offers
    WHERE bank = 'hnb'
      AND db_status IN ('PUBLISHED', 'APPROVED', 'REVIEW_REQUIRED', 'STAGED')
    ORDER BY unique_id
  `);

  console.log(`[hnb-backfill] processing ${result.rows.length} HNB offers (acquire=${acquire})`);

  const imageService = acquire ? new ImageAcquisitionService() : null;
  let updated = 0;
  let imagesFixed = 0;
  let termsFixed = 0;
  let acquiredOk = 0;
  let acquiredFail = 0;

  for (const row of result.rows) {
    const raw = row.raw_offer ?? {};
    const content = asString(raw.rawHtml) || asString(raw.content);
    const logoUrl = asString(
      (raw.images as { logo?: { url?: string } } | undefined)?.logo?.url,
    );
    const thumbRaw = asString(raw.thumb) || logoUrl || row.image_url || '';
    const thumbPath = thumbRaw
      ? thumbRaw
          .replace(/^https?:\/\/[^/]+\//i, '')
          .replace(/^atdi\//i, '')
      : '';

    // Prefer re-parse when we still have HTML evidence.
    let nextDescription = row.description;
    let nextTerms = row.terms;
    let nextLocation = row.merchant_location;
    let nextImageUrl = row.image_url;
    let nextCardEligibility: unknown = undefined;
    let nextInstallmentPlans: unknown = undefined;
    let nextValidFrom: string | null | undefined = undefined;
    let nextValidTo: string | null | undefined = undefined;

    if (content) {
      const parsed = parseHNBDetail(
        row.unique_id.replace(/^hnb_/, ''),
        {
          id: row.unique_id.replace(/^hnb_/, ''),
          title: row.title,
          from: asString(raw.from) || '2020-01-01',
          to: asString(raw.to) || '2099-12-31',
          cardType: row.card_type || asString(raw.cardType) || '',
          content,
          thumb: thumbPath || undefined,
        },
        row.category || 'General',
        0,
      );

      if (parsed) {
        nextDescription = parsed.offer.description || nextDescription;
        nextTerms = termsFromOffer(parsed.offer) || nextTerms;
        nextLocation = parsed.merchant.location || nextLocation;
        nextImageUrl = parsed.images.logo?.url || parsed.images.images[0]?.url || nextImageUrl;
        nextCardEligibility = parsed.cardEligibility;
        if (parsed.installmentPlans?.length) {
          nextInstallmentPlans = parsed.installmentPlans;
        }
        // Never persist parser placeholder dates (used when Venus from/to are missing).
        const validity = parsed.validityPeriods?.[0];
        const parsedFrom = validity?.validFrom ?? null;
        const parsedTo = validity?.validTo ?? null;
        if (parsedFrom && parsedFrom !== '2020-01-01') nextValidFrom = parsedFrom;
        if (parsedTo && parsedTo !== '2099-12-31') nextValidTo = parsedTo;
      }
    } else if (nextImageUrl) {
      nextImageUrl = absolutizeHnbImageUrl(nextImageUrl);
    }

    if (nextImageUrl) nextImageUrl = absolutizeHnbImageUrl(nextImageUrl);

    let verifiedPatch: Record<string, unknown> | null = null;
    if (acquire && imageService && nextImageUrl) {
      const acquired = await imageService.acquire(nextImageUrl);
      if (acquired.status === 'VERIFIED' && acquired.image) {
        acquiredOk++;
        verifiedPatch = {
          verifiedImage: acquired.image,
          imageVerificationStatus: 'VERIFIED',
        };
        nextImageUrl = `/api/images/${acquired.image.storageKey}`;
      } else {
        acquiredFail++;
        verifiedPatch = { imageVerificationStatus: acquired.status };
      }
    }

    const imageChanged = nextImageUrl !== row.image_url;
    const termsChanged = (nextTerms || '') !== (row.terms || '');
    const descChanged = (nextDescription || '') !== (row.description || '');
    const locChanged = (nextLocation || '') !== (row.merchant_location || '');
    const plansChanged = nextInstallmentPlans != null;
    const datesChanged = nextValidFrom != null || nextValidTo != null;
    if (
      !imageChanged &&
      !termsChanged &&
      !descChanged &&
      !locChanged &&
      !plansChanged &&
      !datesChanged &&
      !verifiedPatch
    ) {
      continue;
    }

    const rewrittenRaw = rewriteImageJson(raw) as Record<string, unknown>;
    if (verifiedPatch) Object.assign(rewrittenRaw, verifiedPatch);

    await pool.query(
      `UPDATE offers SET
         image_url = COALESCE($2, image_url),
         description = COALESCE($3, description),
         terms = COALESCE($4, terms),
         merchant_location = COALESCE($5, merchant_location),
         card_eligibility = COALESCE($6::jsonb, card_eligibility),
         installment_plans = COALESCE($7::jsonb, installment_plans),
         valid_from = COALESCE($8::date, valid_from),
         valid_to = COALESCE($9::date, valid_to),
         image_storage_key = COALESCE($10, image_storage_key),
         image_source_url = COALESCE($11, image_source_url),
         image_content_hash = COALESCE($12, image_content_hash),
         image_mime_type = COALESCE($13, image_mime_type),
         image_size_bytes = COALESCE($14, image_size_bytes),
         raw_offer = $15::jsonb,
         pending_candidate = CASE
           WHEN pending_candidate IS NULL THEN pending_candidate
           ELSE $16::jsonb
         END,
         updated_at = NOW()
       WHERE id = $1`,
      [
        row.id,
        nextImageUrl,
        nextDescription,
        nextTerms,
        nextLocation,
        nextCardEligibility ? JSON.stringify(nextCardEligibility) : null,
        nextInstallmentPlans ? JSON.stringify(nextInstallmentPlans) : null,
        nextValidFrom ?? null,
        nextValidTo ?? null,
        verifiedPatch && (verifiedPatch.verifiedImage as { storageKey?: string } | undefined)?.storageKey
          ? (verifiedPatch.verifiedImage as { storageKey: string }).storageKey
          : null,
        verifiedPatch && (verifiedPatch.verifiedImage as { sourceUrl?: string } | undefined)?.sourceUrl
          ? (verifiedPatch.verifiedImage as { sourceUrl: string }).sourceUrl
          : null,
        verifiedPatch && (verifiedPatch.verifiedImage as { contentHash?: string } | undefined)?.contentHash
          ? (verifiedPatch.verifiedImage as { contentHash: string }).contentHash
          : null,
        verifiedPatch && (verifiedPatch.verifiedImage as { mimeType?: string } | undefined)?.mimeType
          ? (verifiedPatch.verifiedImage as { mimeType: string }).mimeType
          : null,
        verifiedPatch && (verifiedPatch.verifiedImage as { sizeBytes?: number } | undefined)?.sizeBytes
          ? (verifiedPatch.verifiedImage as { sizeBytes: number }).sizeBytes
          : null,
        JSON.stringify(rewrittenRaw),
        JSON.stringify(
          row.pending_candidate
            ? Object.assign(rewriteImageJson(row.pending_candidate) as object, verifiedPatch ?? {})
            : null,
        ),
      ],
    );

    updated++;
    if (imageChanged) imagesFixed++;
    if (termsChanged) termsFixed++;
  }

  // Safety net: any remaining SPA host image URLs.
  const spa = await pool.query(`
    UPDATE offers
    SET image_url = regexp_replace(image_url, '^https?://(www\\.)?hnb\\.lk/(atdi/)?', 'https://assets.hnb.lk/atdi/', 'i'),
        updated_at = NOW()
    WHERE image_url ~* '^https?://(www\\.)?hnb\\.lk/'
      AND image_url !~* '^https?://assets\\.hnb\\.lk/'
    RETURNING unique_id
  `);

  console.log(
    `[hnb-backfill] updated=${updated} imagesFixed=${imagesFixed} termsFixed=${termsFixed} spaRewrite=${spa.rowCount} acquireOk=${acquiredOk} acquireFail=${acquiredFail}`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });

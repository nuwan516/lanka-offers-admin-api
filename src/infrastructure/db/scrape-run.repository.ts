/**
 * Scrape-run fencing, offer upsert, and LLM fingerprint persistence.
 */

import { pool, withTransaction } from './db-client';
import type { Offer } from '@/domain/offers';
import type { ValidatorReport } from '@/domain/validation';
import type { OfferLifecycleStatus, OfferChangeStatus } from '@/domain/lifecycle';
import { classifyScraperFailure } from '@/domain/failure-classifier';
import { resolveCanonicalMerchant } from '@/domain/merchant-canonicalizer';
import { determineLocationScope } from '@/domain/location-scope';
import { syncOfferBranches } from './offer-branches';

// ─── Scrape Runs & Fencing ───────────────────────────────────────────────────

export interface FencingToken {
  bank: string;
  jobId: string;
  leaseGeneration: number;
}

export class FencingViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FencingViolationError';
  }
}

export async function assertActiveLease(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rowCount?: number | null }> },
  fencingToken?: FencingToken,
  forShare = false
): Promise<void> {
  if (!fencingToken) return;
  const res = await client.query(
    `SELECT 1 FROM scraper_leases
     WHERE (bank = $1 OR bank = 'all')
       AND job_id = $2
       AND lease_generation = $3
       AND released_at IS NULL
       AND expires_at >= NOW()
     ${forShare ? 'FOR SHARE' : ''}`,
    [fencingToken.bank.toLowerCase(), fencingToken.jobId, fencingToken.leaseGeneration]
  );
  if ((res.rowCount ?? 0) === 0) {
    throw new FencingViolationError(
      `Fencing violation: Worker '${fencingToken.jobId}' (gen ${fencingToken.leaseGeneration}) has lost the lease for bank '${fencingToken.bank}'. Mutation rejected.`
    );
  }
}

export async function createScrapeRun(
  bank: string,
  mode: string,
  triggeredBy: string,
  fencingToken?: FencingToken
): Promise<string> {
  if (fencingToken) {
    await assertActiveLease(pool, fencingToken);
  }
  const res = await pool.query<{ id: string }>(
    `INSERT INTO scrape_runs (bank, mode, triggered_by, status, job_id, lease_generation)
     VALUES ($1, $2, $3, 'running', $4, $5)
     RETURNING id`,
    [bank, mode, triggeredBy, fencingToken?.jobId ?? null, fencingToken?.leaseGeneration ?? null]
  );
  return res.rows[0].id;
}

export interface CompleteScrapeRunStats {
  found: number;
  newCount: number;
  changed: number;
  unchanged: number;
  errors: number;
  status?: string;
  errorMessage?: string;
}

export interface CompleteScrapeRunResult {
  status: string;
  anomalyWarning: string | null;
}

export async function completeScrapeRun(
  runId: string,
  stats: CompleteScrapeRunStats,
  fencingToken?: FencingToken
): Promise<CompleteScrapeRunResult> {
  if (fencingToken) {
    await assertActiveLease(pool, fencingToken);
  }
  let finalStatus = stats.status ?? 'completed';
  let finalErrorMessage = stats.errorMessage ?? null;

  try {
    const runRes = await pool.query<{ bank: string }>(
      `SELECT bank FROM scrape_runs WHERE id = $1`,
      [runId]
    );
    const bank = runRes.rows[0]?.bank;

    if (bank) {
      const prevRes = await pool.query<{ offers_found: number }>(
        `SELECT offers_found
         FROM scrape_runs
         WHERE bank = $1 AND id != $2 AND status IN ('completed', 'warning')
         ORDER BY started_at DESC
         LIMIT 1`,
        [bank, runId]
      );

      const prevRun = prevRes.rows[0];
      const prevFound = prevRun ? Number(prevRun.offers_found) : null;

      if (!stats.status || stats.status === 'completed') {
        if (stats.found === 0) {
          finalStatus = 'warning';
          finalErrorMessage = prevFound !== null && prevFound > 0
            ? `Suspicious zero-result run: 0 offers found (previous run found ${prevFound}). Possible DOM layout change, WAF blocking, or broken selectors.`
            : `Zero offers found: Bank source returned empty results.`;
        } else if (prevFound !== null && prevFound >= 10 && stats.found <= Math.floor(prevFound * 0.5)) {
          const dropPct = Math.round(((prevFound - stats.found) / prevFound) * 100);
          finalStatus = 'warning';
          finalErrorMessage = `Suspicious volume collapse: Found ${stats.found} offers vs ${prevFound} previously (-${dropPct}%). Possible category or pagination failure.`;
        } else if (prevFound !== null && prevFound >= 10 && stats.found >= prevFound * 3) {
          const surgePct = Math.round(((stats.found - prevFound) / prevFound) * 100);
          finalStatus = 'warning';
          finalErrorMessage = `Suspicious volume surge: Found ${stats.found} offers vs ${prevFound} previously (+${surgePct}%). Possible loop or duplicate inflation.`;
        } else if (stats.errors > 0 && stats.errors >= Math.max(1, Math.floor(stats.found * 0.3))) {
          finalStatus = 'warning';
          finalErrorMessage = `High persistence error rate: ${stats.errors} errors across ${stats.found} offers.`;
        }
      }
    }
  } catch {
    // If anomaly lookup encounters an error, proceed with basic stats
  }

  let failureClassification: string | null = null;
  if (finalStatus === 'warning' && finalErrorMessage) {
    try {
      failureClassification = classifyScraperFailure(finalErrorMessage, {
        offersFound: stats.found,
        ruleErrors: stats.errors,
      }).classification;
    } catch {
      // Non-blocking
    }
  }

  await pool.query(
    `UPDATE scrape_runs
     SET status = $2, finished_at = NOW(),
         offers_found = $3, offers_new = $4, offers_changed = $5,
         offers_unchanged = $6, errors = $7, error_message = $8,
         failure_classification = $9
     WHERE id = $1`,
    [runId, finalStatus, stats.found, stats.newCount, stats.changed, stats.unchanged, stats.errors, finalErrorMessage, failureClassification]
  );

  return {
    status: finalStatus,
    anomalyWarning: finalStatus === 'warning' ? finalErrorMessage : null,
  };
}

export async function failScrapeRun(runId: string, errorMessage: string, fencingToken?: FencingToken): Promise<void> {
  if (fencingToken) {
    await assertActiveLease(pool, fencingToken);
  }
  const analysis = classifyScraperFailure(errorMessage);
  await pool.query(
    `UPDATE scrape_runs
     SET status = 'failed', finished_at = NOW(), error_message = $2, failure_classification = $3
     WHERE id = $1`,
    [runId, errorMessage, analysis.classification]
  );
}

// ─── Offers ──────────────────────────────────────────────────────────────────

export type UpsertStatus = 'NEW' | 'CHANGED' | 'UNCHANGED';

export interface UpsertResult {
  id: string;
  isNew: boolean;
  isChanged: boolean;
  isUnchanged: boolean;
  status: UpsertStatus;
  /** True when the changed candidate was staged into `pending_candidate`
   *  instead of overwriting a live PUBLISHED row. */
  staged: boolean;
}

export interface OfferLifecycleDecision {
  /** The quality-gate decision for the freshly-scraped candidate. `change_status`
   *  (NEW/CHANGED) is determined internally from the upsert branch taken, not
   *  by the caller, since that's only known once the existing row is read. */
  lifecycleStatus: OfferLifecycleStatus;
}

const NEW_CHANGE_STATUS: OfferChangeStatus = 'NEW';
const CHANGED_CHANGE_STATUS: OfferChangeStatus = 'CHANGED';

function offerColumnValues(offer: Offer, rawOfferSource?: Offer) {
  const validity = offer.validityPeriods?.[0];
  const merchantName = offer.merchant?.name ?? offer.title;
  const canonicalRes = resolveCanonicalMerchant(merchantName);
  // `terms` is read by determineLocationScope, but that parameter type does
  // not list it yet (location-scope.ts). A non-literal keeps the property.
  const scopeInput = {
    location: offer.merchant?.location,
    title: offer.title,
    description: offer.offer?.description,
    merchantName,
    addresses: offer.merchant?.addresses,
    geoLocations: offer.merchant?.geocodedLocations,
    terms: offer.offer?.generalTerms,
  };
  const scopeRes = determineLocationScope(scopeInput);
  const merchantPhone = offer.merchant?.phone?.[0] ?? null;
  const imageUrl = offer.images?.images?.[0]?.url ?? offer.images?.logo?.url ?? null;
  const termsText = (offer.offer as any)?.terms ?? (offer.offer?.generalTerms?.length ? offer.offer.generalTerms.join('\n') : null);

  return {
    validFrom: validity?.validFrom ?? null,
    validTo: validity?.validTo ?? null,
    discount: offer.offer?.discountPercentage?.toString() ?? null,
    cardEligibility: JSON.stringify(offer.cardEligibility ?? {}),
    geoLocations: JSON.stringify(offer.merchant?.geocodedLocations ?? []),
    rawOffer: JSON.stringify(rawOfferSource ?? offer),
    candidateJson: JSON.stringify(offer),
    canonicalMerchant: canonicalRes.canonicalName,
    locationScope: scopeRes.scope,
    description: offer.offer?.description ?? null,
    terms: termsText,
    minSpend: offer.transactionRange?.min ?? null,
    maxDiscount: (offer.transactionRange as any)?.maxDiscount ?? null,
    maxBillValue: (offer.transactionRange as any)?.maxBillValue ?? (offer.transactionRange?.max ?? null),
    installmentPlans: JSON.stringify(offer.installmentPlans ?? []),
    recurrence: JSON.stringify((validity as any)?.recurrence ?? {}),
    bookingRequired: Boolean(offer.offer?.bookingRequired),
    bookingPhone: merchantPhone,
    pdfTermsUrl: (offer.offer as any)?.termsPdfUrl ?? null,
    imageUrl: imageUrl,
  };
}

/**
 * Insert or conditionally update an offer, respecting the staging/review
 * lifecycle:
 *
 *  - Same `unique_id` + same `content_hash` → NO WRITE at all (zero-cost
 *    control invariant — not even `updated_at` bumps).
 *  - New identity → inserted directly with the caller's quality decision.
 *    Stores effective offer in columns, preserving rawOfferSource in `raw_offer`.
 *  - Changed identity, currently PUBLISHED → the live published columns are
 *    left untouched; the new candidate is staged into `pending_candidate`
 *    for review/approval instead of silently going live.
 *  - Changed identity, NOT yet published (still DISCOVERED/REVIEW_REQUIRED/
 *    APPROVED/REJECTED) → nothing public to protect, so the row is updated
 *    directly with a fresh quality decision, same as before this feature.
 *
 * Runs inside a transaction with `SELECT ... FOR UPDATE` so concurrent
 * scrape runs for the same offer can't race each other.
 * If fencingToken is provided, atomically verifies active lease with FOR SHARE.
 */
export async function upsertOffer(
  offer: Offer,
  runId: string,
  decision: OfferLifecycleDecision,
  fencingToken?: FencingToken,
  rawOffer?: Offer
): Promise<UpsertResult> {
  return withTransaction(async (client) => {
    if (fencingToken) {
      await assertActiveLease(client, fencingToken, true);
    }
    const existingRes = await client.query<{
      id: string;
      content_hash: string | null;
      image_content_hash: string | null;
      db_status: string;
    }>(
      `SELECT id, content_hash, image_content_hash, db_status FROM offers WHERE unique_id = $1 FOR UPDATE`,
      [offer.uniqueId]
    );
    const existing = existingRes.rows[0];
    const cols = offerColumnValues(offer, rawOffer);

    if (!existing) {
      const insertRes = await client.query<{ id: string }>(
        `INSERT INTO offers (
           unique_id, bank, source_url, title, category, card_type,
           merchant_name, merchant_location, discount_percentage,
           valid_from, valid_to, card_eligibility, geo_locations,
           raw_offer, content_hash, scrape_run_id, db_status, change_status,
           canonical_merchant, location_scope, description, terms,
           min_spend, max_discount, max_bill_value, installment_plans,
           recurrence, booking_required, booking_phone, pdf_terms_url, image_url,
           pending_candidate, pending_lifecycle_status
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,
           $19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33
         )
         RETURNING id`,
        [
          offer.uniqueId, offer.source, offer.sourceUrl, offer.title, offer.category, offer.cardType,
          offer.merchant?.name, offer.merchant?.location, cols.discount,
          cols.validFrom, cols.validTo, cols.cardEligibility, cols.geoLocations,
          cols.rawOffer, offer.contentHash, runId, decision.lifecycleStatus, NEW_CHANGE_STATUS,
          cols.canonicalMerchant, cols.locationScope, cols.description, cols.terms,
          cols.minSpend, cols.maxDiscount, cols.maxBillValue, cols.installmentPlans,
          cols.recurrence, cols.bookingRequired, cols.bookingPhone, cols.pdfTermsUrl, cols.imageUrl,
          rawOffer ? cols.candidateJson : null, rawOffer ? decision.lifecycleStatus : null,
        ]
      );
      const newId = insertRes.rows[0].id;
      // Use determined scope — never invent pins for ONLINE / UNRESOLVED.
      await syncOfferBranches(newId, offer.merchant?.geocodedLocations ?? [], {
        locationScope: cols.locationScope,
        client,
      });
      return { id: newId, isNew: true, isChanged: false, isUnchanged: false, status: 'NEW', staged: false };
    }

    if (existing.content_hash === offer.contentHash) {
      // Image bytes have their own version.
      // First-time image verification backfill on an already-stored offer with unchanged
      // business content shouldn't flood the review queue — persist the verified image
      // metadata directly and treat the offer as UNCHANGED.
      if (offer.verifiedImage && !existing.image_content_hash) {
        await client.query(
          `UPDATE offers
           SET image_url = COALESCE(image_url, $2),
               image_storage_key = $3,
               image_content_hash = $4,
               image_mime_type = $5,
               image_size_bytes = $6,
               image_width = $7,
               image_height = $8,
               image_verified_at = $9,
               image_verification_status = 'VERIFIED',
               updated_at = NOW()
           WHERE id = $1`,
          [
            existing.id,
            offer.verifiedImage.sourceUrl,
            offer.verifiedImage.storageKey,
            offer.verifiedImage.contentHash,
            offer.verifiedImage.mimeType,
            offer.verifiedImage.sizeBytes,
            offer.verifiedImage.width ?? null,
            offer.verifiedImage.height ?? null,
            offer.verifiedImage.verifiedAt,
          ],
        );
        return { id: existing.id, isNew: false, isChanged: false, isUnchanged: true, status: 'UNCHANGED', staged: false };
      }
      // If an already-verified image actually changed bytes, stage it for review.
      if (offer.verifiedImage && existing.image_content_hash !== offer.verifiedImage.contentHash) {
        await client.query(
          `UPDATE offers
           SET pending_candidate = $2, pending_lifecycle_status = $3,
               pending_change_status = 'CHANGED', scrape_run_id = $4, updated_at = NOW()
           WHERE id = $1`,
          // Same candidate shape as content-change staging (not evidence-only JSON).
          [existing.id, cols.candidateJson, decision.lifecycleStatus, runId],
        );
        return {
          id: existing.id,
          isNew: false,
          isChanged: true,
          isUnchanged: false,
          status: 'CHANGED',
          staged: true,
        };
      }
      return { id: existing.id, isNew: false, isChanged: false, isUnchanged: true, status: 'UNCHANGED', staged: false };
    }

    if (existing.db_status === 'PUBLISHED') {
      // Protect the live public record — stage the candidate for review.
      // manual_override and live columns (including raw_offer) stay untouched.
      await client.query(
        `UPDATE offers
         SET pending_candidate = $2, pending_lifecycle_status = $3, pending_change_status = 'CHANGED',
             scrape_run_id = $4, updated_at = NOW()
         WHERE id = $1`,
        [existing.id, cols.candidateJson, decision.lifecycleStatus, runId]
      );
      return { id: existing.id, isNew: false, isChanged: true, isUnchanged: false, status: 'CHANGED', staged: true };
    }

    // Not yet published — safe to update directly, no live data to protect.
    // raw_offer stores evidence (rawOfferSource ?? offer), columns store effective.
    await client.query(
      `UPDATE offers SET
         title = $2, category = $3, card_type = $4, merchant_name = $5, merchant_location = $6,
         discount_percentage = $7, valid_from = $8, valid_to = $9, card_eligibility = $10,
         geo_locations = $11, pending_candidate = $12, content_hash = $13, scrape_run_id = $14,
         db_status = $15, change_status = $16,
         canonical_merchant = $17, location_scope = $18, description = $19, terms = $20,
         min_spend = $21, max_discount = $22, max_bill_value = $23, installment_plans = $24,
         recurrence = $25, booking_required = $26, booking_phone = $27, pdf_terms_url = $28, image_url = $29,
         pending_lifecycle_status = $15, pending_change_status = 'CHANGED', updated_at = NOW()
       WHERE id = $1`,
      [
        existing.id, offer.title, offer.category, offer.cardType, offer.merchant?.name, offer.merchant?.location,
        cols.discount, cols.validFrom, cols.validTo, cols.cardEligibility, cols.geoLocations, cols.candidateJson,
        offer.contentHash, runId, decision.lifecycleStatus, CHANGED_CHANGE_STATUS,
        cols.canonicalMerchant, cols.locationScope, cols.description, cols.terms,
        cols.minSpend, cols.maxDiscount, cols.maxBillValue, cols.installmentPlans,
        cols.recurrence, cols.bookingRequired, cols.bookingPhone, cols.pdfTermsUrl, cols.imageUrl,
      ]
    );
    await syncOfferBranches(existing.id, offer.merchant?.geocodedLocations ?? [], {
      locationScope: cols.locationScope,
      client,
    });
    return { id: existing.id, isNew: false, isChanged: true, isUnchanged: false, status: 'CHANGED', staged: false };
  });
}

// ─── LLM validation fingerprint reuse ────────────────────────────────────────

export interface StoredLlmFingerprint {
  offerId: string;
  uniqueId: string;
  contentHash: string | null;
  llmValidatedContentHash: string | null;
  llmPromptVersion: string | null;
  llmValidatorVersion: string | null;
  llmProvider: string | null;
  llmModel: string | null;
  llmScore: number | null;
  llmValid: boolean | null;
  llmStatus: string | null;
  llmValidatedAt: string | null;
}

/**
 * Batch-load the current LLM fingerprint for every offer of a bank, keyed by
 * unique_id. Used to decide, before running the validation pipeline, which
 * offers already have a reusable validation for their current content_hash —
 * so an unchanged offer scraped 100 times calls the LLM 0 more times, not 100.
 */
export async function getLlmFingerprints(bank: string): Promise<Map<string, StoredLlmFingerprint>> {
  const res = await pool.query<{
    id: string; unique_id: string; content_hash: string | null;
    llm_validated_content_hash: string | null; llm_prompt_version: string | null;
    llm_validator_version: string | null; llm_provider: string | null; llm_model: string | null;
    llm_score: number | null; llm_valid: boolean | null; llm_status: string | null;
    llm_validated_at: string | null;
  }>(
    `SELECT id, unique_id, content_hash, llm_validated_content_hash, llm_prompt_version,
            llm_validator_version, llm_provider, llm_model, llm_score, llm_valid,
            llm_status, llm_validated_at
     FROM offers WHERE bank = $1`,
    [bank]
  );

  const map = new Map<string, StoredLlmFingerprint>();
  for (const r of res.rows) {
    map.set(r.unique_id, {
      offerId: r.id,
      uniqueId: r.unique_id,
      contentHash: r.content_hash,
      llmValidatedContentHash: r.llm_validated_content_hash,
      llmPromptVersion: r.llm_prompt_version,
      llmValidatorVersion: r.llm_validator_version,
      llmProvider: r.llm_provider,
      llmModel: r.llm_model,
      llmScore: r.llm_score,
      llmValid: r.llm_valid,
      llmStatus: r.llm_status,
      llmValidatedAt: r.llm_validated_at,
    });
  }
  return map;
}

export interface LlmFingerprintMeta {
  contentHash: string;
  promptVersion: string;
  validatorVersion: string;
  /** 'validated' (LLM actually ran) | 'reused' | 'skipped_budget' | 'review_required' */
  status: string;
}

export async function saveValidationReport(
  offerId: string,
  uniqueId: string,
  runId: string,
  report: ValidatorReport,
  fingerprint?: LlmFingerprintMeta,
  staged = false,
  fencingToken?: FencingToken
): Promise<void> {
  if (fencingToken) {
    await assertActiveLease(pool, fencingToken);
  }
  const llm = report.llmValidation;
  await pool.query(
    `INSERT INTO validation_reports (
       offer_id, unique_id, scrape_run_id, passed,
       rule_errors, rule_warnings,
       llm_score, llm_valid, llm_provider, llm_model, llm_reasoning, llm_issues
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      offerId, uniqueId, runId, report.passed,
      JSON.stringify(report.ruleValidation.errors),
      JSON.stringify(report.ruleValidation.warnings),
      llm?.extractionScore ?? null,
      llm?.isValidOffer ?? null,
      llm?.provider ?? null,
      llm?.model ?? null,
      llm?.reasoning ?? null,
      JSON.stringify(llm?.issues ?? []),
    ]
  );

  // The LLM fingerprint always reflects "this content_hash's LLM opinion"
  // regardless of publish state — must persist so reuse-checking on the
  // NEXT scrape works even while a candidate sits staged awaiting review.
  await pool.query(
    `UPDATE offers
     SET llm_validated_content_hash = $2, llm_prompt_version = $3,
         llm_validator_version = $4, llm_provider = $5, llm_model = $6,
         llm_status = $7, llm_validated_at = NOW()
     WHERE id = $1`,
    [
      offerId,
      fingerprint?.contentHash ?? null,
      fingerprint?.promptVersion ?? null,
      fingerprint?.validatorVersion ?? null,
      llm?.provider ?? null,
      llm?.model ?? null,
      fingerprint?.status ?? null,
    ]
  );

  if (staged) {
    await pool.query(
      `UPDATE offers SET pending_validation = $2 WHERE id = $1`,
      [offerId, JSON.stringify({
        rulePassed: report.ruleValidation.valid,
        ruleErrors: report.ruleValidation.errors,
        ruleWarnings: report.ruleValidation.warnings,
        llmScore: llm?.extractionScore ?? null,
        llmValid: llm?.isValidOffer ?? null,
      })]
    );
  } else {
    await pool.query(
      `UPDATE offers SET rule_passed = $2, rule_errors = $3, rule_warnings = $4, llm_score = $5, llm_valid = $6
       WHERE id = $1`,
      [
        offerId, report.passed,
        JSON.stringify(report.ruleValidation.errors),
        JSON.stringify(report.ruleValidation.warnings),
        llm?.extractionScore ?? null,
        llm?.isValidOffer ?? null,
      ]
    );
  }
}

// ─── Admin read API for scrape / sync runs ───────────────────────────────────

export interface ScrapeRunRecord {
  id: string;
  bank: string;
  mode: string;
  status: string;
  triggered_by: string;
  started_at: string;
  finished_at: string | null;
  offers_found: number;
  offers_new: number;
  offers_changed: number;
  offers_unchanged: number;
  errors: number;
  error_message: string | null;
}

export class ScrapeRunRepository {
  public async getRuns(filters?: { bank?: string; status?: string; limit?: number }): Promise<ScrapeRunRecord[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    let i = 1;

    if (filters?.bank) {
      conditions.push(`bank = $${i++}`);
      params.push(filters.bank);
    }
    if (filters?.status) {
      conditions.push(`status = $${i++}`);
      params.push(filters.status);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(filters?.limit ?? 50, 100);

    const result = await pool.query<ScrapeRunRecord>(
      `SELECT * FROM scrape_runs ${where} ORDER BY started_at DESC LIMIT $${i}`,
      [...params, limit]
    );
    return result.rows;
  }

  public async getRunById(id: string): Promise<ScrapeRunRecord | null> {
    const result = await pool.query<ScrapeRunRecord>('SELECT * FROM scrape_runs WHERE id = $1', [id]);
    return result.rows[0] ?? null;
  }

  public async getOffersForRun(runId: string) {
    const result = await pool.query(
      `SELECT id, unique_id, title, bank, merchant_name, llm_score, rule_passed, db_status, created_at
       FROM offers WHERE scrape_run_id = $1 ORDER BY created_at DESC`,
      [runId]
    );
    return result.rows;
  }

  public async getSyncRuns(limit = 20) {
    const lim = Math.min(limit, 100);
    const rows = await pool.query(`SELECT * FROM offer_sync_runs ORDER BY started_at DESC LIMIT $1`, [lim]);
    return rows.rows;
  }
}

export const scrapeRunRepository = new ScrapeRunRepository();


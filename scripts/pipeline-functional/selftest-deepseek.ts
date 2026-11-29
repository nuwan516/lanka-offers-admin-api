#!/usr/bin/env ts-node
/**
 * Hands-on pipeline self-test (not unit tests):
 *  1) Inspect real dry-run offers for field/data-quality breaks
 *  2) Run DeepSeek LLM validation on a small borderline sample
 *  3) Confirm content-hash reuse path (second pass, no second paid call)
 *
 * Env (process-local):
 *   LLM_PRIMARY_PROVIDER=deepseek
 *   ALLOW_PAID_LLM_FALLBACK=true
 *   DEEPSEEK_MONTHLY_REQUEST_LIMIT=50
 *   LLM_VALIDATION_ENABLED=true
 *
 *   npx ts-node -r tsconfig-paths/register scripts/pipeline-selftest-deepseek.ts
 */
import 'dotenv/config';

process.env.LLM_PRIMARY_PROVIDER = 'deepseek';
process.env.ALLOW_PAID_LLM_FALLBACK = 'true';
process.env.LLM_MODE = 'allow_paid';
process.env.DEEPSEEK_MONTHLY_REQUEST_LIMIT = process.env.DEEPSEEK_MONTHLY_REQUEST_LIMIT || '50';
process.env.LLM_VALIDATION_ENABLED = 'true';

import * as fs from 'fs';
import * as path from 'path';
import { OfferValidator } from '@/validation/offer-validator';
import { determineLocationScope } from '@/domain/location-scope';
import { LocationScope } from '@/domain/enums';
import { GeocodingVerifier } from '@/geo/geocoding-verifier';
import { parsePeriod } from '@/parsing/period/period-engine';
import { LlmValidator, resolveLlmProvider } from '@/infrastructure/llm/llm-validator';
import { buildReusableLlmValidation } from '@/validation/llm-reuse';
import { resetCostControlConfigCache, getCostControlConfig } from '@/config/cost-control';
import type { Offer } from '@/domain/offers';
import type { LlmValidationResult } from '@/domain/validation';

const ROOT = path.resolve(__dirname, '../..');
const OUT_DIR = path.join(ROOT, 'reports', 'pipeline-functional-test');
const DRY = path.join(ROOT, 'output', 'dry-runs');
const BANKS = ['boc', 'combank', 'dfcc', 'hnb', 'ndb', 'nsb', 'pabc', 'peoples', 'sampath', 'seylan'];

resetCostControlConfigCache();

function latestOffers(bank: string): { stamp: string; offers: Offer[] } | null {
  const bankDir = path.join(DRY, bank);
  if (!fs.existsSync(bankDir)) return null;
  const stamps = fs
    .readdirSync(bankDir)
    .filter((d) => fs.existsSync(path.join(bankDir, d, 'normalized-offers.json')))
    .sort()
    .reverse();
  if (!stamps[0]) return null;
  const offers = JSON.parse(
    fs.readFileSync(path.join(bankDir, stamps[0], 'normalized-offers.json'), 'utf8')
  ) as Offer[];
  return { stamp: stamps[0], offers };
}

function inspectOffer(o: Offer) {
  const missing: string[] = [];
  if (!o.title?.trim()) missing.push('title');
  if (!o.merchant?.name?.trim()) missing.push('merchant');
  const hasDiscount =
    o.offer?.discountPercentage != null && String(o.offer.discountPercentage).length > 0;
  const hasDesc = (o.offer?.description?.trim().length ?? 0) > 0;
  const hasInstallment = (o.installmentPlans?.length ?? 0) > 0;
  if (!hasDiscount && !hasDesc && !hasInstallment) missing.push('offerValue');
  if (!o.validityPeriods?.some((p) => p.validTo)) missing.push('validTo');
  const loc =
    !!o.merchant?.location ||
    (o.merchant?.addresses?.length ?? 0) > 0 ||
    (o.offer?.generalTerms?.length ?? 0) > 0;
  if (!loc) missing.push('locationSignal');
  if (!o.contentHash) missing.push('contentHash');
  if (!o.rawHtml && !o.sourceUrl) missing.push('rawEvidence');

  const inventedCoords =
    Array.isArray((o.merchant as { geocodedLocations?: unknown[] } | undefined)?.geocodedLocations) &&
    ((o.merchant as { geocodedLocations?: unknown[] }).geocodedLocations?.length ?? 0) > 0 &&
    (() => {
      const scope = determineLocationScope({
        merchantName: o.merchant?.name,
        title: o.title,
        description: o.offer?.description,
        addresses: o.merchant?.addresses ?? [],
        terms: o.offer?.generalTerms ?? [],
        location: o.merchant?.location,
      });
      return (
        (scope.scope === LocationScope.ONLINE || scope.scope === LocationScope.NATIONWIDE) &&
        scope.isGeocodableToCoordinates
      );
    })();

  return { missing, inventedCoords: !!inventedCoords };
}

function pickBorderline(offers: Offer[], bank: string, n: number): Offer[] {
  const validator = new OfferValidator();
  const scored = offers.map((o) => {
    const insp = inspectOffer(o);
    const rules = validator.validate(o);
    let score = 0;
    if (!rules.valid) score += 3;
    score += insp.missing.length;
    if (!o.offer?.discountPercentage) score += 1;
    if ((o.offer?.description?.trim().length ?? 0) < 20) score += 1;
    return { o, score, bank };
  });
  return scored
    .sort((a, b) => b.score - a.score)
    .filter((x) => x.o.contentHash && (x.o.rawHtml || x.o.sourceUrl || x.o.offer?.description))
    .slice(0, n)
    .map((x) => x.o);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // ── 1) Hands-on quality inspection ───────────────────────────────────────
  const bankReports: unknown[] = [];
  const borderlinePool: Array<{ bank: string; offer: Offer }> = [];

  for (const bank of BANKS) {
    const pack = latestOffers(bank);
    if (!pack) {
      bankReports.push({ bank, status: 'NO_ARTIFACT' });
      continue;
    }
    const sample = pack.offers.slice(0, 40);
    const validator = new OfferValidator();
    let pass = 0;
    let fail = 0;
    const missingCounts = new Map<string, number>();
    const examples: unknown[] = [];
    for (const o of sample) {
      const insp = inspectOffer(o);
      const rules = validator.validate(o);
      if (rules.valid) pass += 1;
      else fail += 1;
      for (const m of insp.missing) missingCounts.set(m, (missingCounts.get(m) ?? 0) + 1);
      if ((insp.missing.length || !rules.valid) && examples.length < 3) {
        examples.push({
          uniqueId: o.uniqueId,
          title: o.title?.slice(0, 90),
          missing: insp.missing,
          ruleErrors: rules.errors?.map((e) => e.message).slice(0, 3) ?? [],
          discount: o.offer?.discountPercentage ?? null,
          validTo: o.validityPeriods?.map((p) => p.validTo).filter(Boolean) ?? [],
          merchant: o.merchant?.name,
          location: o.merchant?.location ?? null,
          addresses: o.merchant?.addresses?.slice(0, 2) ?? [],
        });
      }
      if (insp.missing.length >= 1 || !rules.valid) {
        borderlinePool.push({ bank, offer: o });
      }
    }
    bankReports.push({
      bank,
      stamp: pack.stamp,
      sampled: sample.length,
      totalInArtifact: pack.offers.length,
      rulePass: pass,
      ruleFail: fail,
      missingFieldCounts: Object.fromEntries([...missingCounts.entries()].sort((a, b) => b[1] - a[1])),
      examples,
    });
  }

  // Date spot-check on real offer period text when available
  const dateSpot: unknown[] = [];
  for (const bank of ['boc', 'combank', 'pabc', 'nsb']) {
    const pack = latestOffers(bank);
    if (!pack) continue;
    for (const o of pack.offers.slice(0, 15)) {
      const raw =
        o.validityPeriods?.[0]?.rawPeriodText ||
        o.offer?.generalTerms?.find((t) => /\d{4}|\bjan|\bfeb|\bmar|\bapr|\bmay|\bjun|\bjul|\baug|\bsep|\boct|\bnov|\bdec\b/i.test(t)) ||
        null;
      if (!raw) continue;
      const parsed = parsePeriod(raw, { today: '2026-11-27', fallbackYear: 2026 });
      dateSpot.push({
        bank,
        uniqueId: o.uniqueId,
        raw: String(raw).slice(0, 120),
        storedValidTo: o.validityPeriods?.map((p) => p.validTo) ?? [],
        reparsed: parsed.map((p) => ({
          validFrom: p.validFrom,
          validTo: p.validTo,
          periodType: p.periodType,
          recurrenceType: p.recurrenceType,
          recurrenceDays: p.recurrenceDays,
        })),
      });
      if (dateSpot.length >= 8) break;
    }
    if (dateSpot.length >= 8) break;
  }

  // Geo pin invariant spot-check
  const geoPins = [
    LocationScope.ONLINE,
    LocationScope.NATIONWIDE,
    LocationScope.EXPLICIT_BRANCH,
  ].map((scope) => {
    const v = GeocodingVerifier.verifyResult(
      {
        success: true,
        searchAddress: 'Galle Road, Colombo 03',
        formattedAddress: 'Galle Road, Colombo, Sri Lanka',
        latitude: 6.908,
        longitude: 79.851,
        types: ['route'],
        timestamp: new Date().toISOString(),
        source: 'geocoding_api',
      },
      'Galle Road, Colombo 03',
      'EXACT_ADDRESS',
      scope
    );
    return {
      scope,
      isVerifiedExactPin: v.isVerifiedExactPin,
      rejectionReason: v.rejectionReason ?? null,
    };
  });

  // ── 2) DeepSeek LLM sample ───────────────────────────────────────────────
  const policy = getCostControlConfig();
  const resolved = resolveLlmProvider();
  const llmMeta = {
    configuredPrimary: policy.llm.primaryProvider,
    allowPaidFallback: policy.llm.allowPaidFallback,
    deepseekLimit: policy.services.deepseek_llm?.limit,
    deepseekEnabled: policy.services.deepseek_llm?.enabled,
    resolvedProvider: resolved.provider,
    hasApiKey: Boolean(resolved.apiKey),
  };

  const picks: Array<{ bank: string; offer: Offer }> = [];
  for (const bank of BANKS) {
    const pack = latestOffers(bank);
    if (!pack) continue;
    for (const o of pickBorderline(pack.offers, bank, 1)) {
      picks.push({ bank, offer: o });
    }
  }
  // Prefer offers with raw evidence; cap at 8
  const llmSample = picks
    .filter((p) => p.offer.rawHtml || p.offer.sourceUrl)
    .slice(0, 8);

  const llmValidator = new LlmValidator({ provider: 'deepseek', timeoutMs: 45_000 });
  const llmResults: unknown[] = [];
  let reuseOk: boolean | null = null;
  let reuseDetail: unknown = null;

  if (!llmValidator.isAvailable) {
    llmResults.push({ skipped: true, reason: 'DEEPSEEK_API_KEY missing' });
  } else {
    for (const { bank, offer } of llmSample) {
      const first = await llmValidator.validate(offer, {
        rawHtml: offer.rawHtml,
        sourceUrl: offer.sourceUrl,
      });
      const inventsMoney =
        !!first?.suggestedTitle &&
        /(?:up\s+to\s+)?\d+\s*%/i.test(first.suggestedTitle) &&
        !(offer.title || '').match(/(?:up\s+to\s+)?\d+\s*%/i) &&
        !String(offer.offer?.description || '').match(/(?:up\s+to\s+)?\d+\s*%/i);
      const inventsCoords =
        /(?:latitude|longitude|-?\d+\.\d+\s*,\s*-?\d+\.\d+)/i.test(first?.reasoning || '') &&
        /invent|assum|guess|approx/i.test(first?.reasoning || '');

      llmResults.push({
        bank,
        uniqueId: offer.uniqueId,
        title: offer.title?.slice(0, 100),
        provider: first?.provider,
        model: first?.model,
        issues: first?.issues ?? [],
        extractionScore: first?.extractionScore ?? null,
        isValidOffer: first?.isValidOffer ?? null,
        confidence: first?.confidence ?? null,
        reasoning: (first?.reasoning || '').slice(0, 400),
        suggestedTitle: first?.suggestedTitle,
        inventsMoneyLikeTitle: inventsMoney,
        inventsCoordsInReasoning: inventsCoords,
        rawCompared: first?.rawCompared ?? false,
      });
    }

    // 3) Content-hash reuse: synthetic fingerprint from first successful result
    const firstOk = llmResults.find(
      (r) => r && typeof r === 'object' && (r as { extractionScore?: number }).extractionScore != null
        && !((r as { issues?: string[] }).issues || []).includes('BUDGET_BLOCKED')
        && !((r as { issues?: string[] }).issues || []).includes('LLM_VALIDATION_FAILED')
    ) as
      | {
          uniqueId: string;
          extractionScore: number;
          isValidOffer: boolean;
          provider: string;
          model: string;
        }
      | undefined;

    if (firstOk) {
      const offer = llmSample.find((p) => p.offer.uniqueId === firstOk.uniqueId)!.offer;
      const fingerprint = {
        offerId: 'selftest',
        uniqueId: offer.uniqueId,
        contentHash: offer.contentHash,
        llmValidatedContentHash: offer.contentHash,
        llmPromptVersion: getCostControlConfig().llm.promptVersion,
        llmValidatorVersion: getCostControlConfig().llm.validatorVersion,
        llmProvider: firstOk.provider,
        llmModel: firstOk.model,
        llmScore: firstOk.extractionScore,
        llmValid: firstOk.isValidOffer,
        llmStatus: 'validated',
        llmValidatedAt: new Date().toISOString(),
      };
      const reused = buildReusableLlmValidation(fingerprint, offer, {
        promptVersion: getCostControlConfig().llm.promptVersion,
        validatorVersion: getCostControlConfig().llm.validatorVersion,
        provider: firstOk.provider as 'deepseek',
      });
      const changed = buildReusableLlmValidation(
        { ...fingerprint, llmValidatedContentHash: 'deadbeef' },
        offer,
        {
          promptVersion: getCostControlConfig().llm.promptVersion,
          validatorVersion: getCostControlConfig().llm.validatorVersion,
          provider: firstOk.provider as 'deepseek',
        }
      );
      reuseOk = Boolean(reused) && changed === null;
      reuseDetail = {
        sameHashReused: Boolean(reused),
        reuseReasoning: reused?.reasoning ?? null,
        changedHashBlocked: changed === null,
      };
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    mode: 'AI_SELFTEST_HANDS_ON_NOT_UNIT_TESTS',
    llmMeta,
    banks: bankReports,
    dateSpotChecks: dateSpot,
    geoPins,
    llmSampleSize: llmSample.length,
    llmResults,
    contentHashReuse: { ok: reuseOk, detail: reuseDetail },
  };

  const outPath = path.join(OUT_DIR, 'selftest-deepseek.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify(
      {
        wrote: path.relative(ROOT, outPath),
        llmMeta,
        banks: bankReports.length,
        llmCalls: llmResults.length,
        reuseOk,
        llmScores: llmResults.map((r) =>
          typeof r === 'object' && r
            ? {
                id: (r as { uniqueId?: string }).uniqueId,
                score: (r as { extractionScore?: number }).extractionScore,
                issues: (r as { issues?: string[] }).issues,
              }
            : r
        ),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

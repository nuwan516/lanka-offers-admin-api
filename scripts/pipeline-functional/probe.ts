#!/usr/bin/env ts-node
/**
 * Offline pipeline functional probe — dry-run artifacts + fixtures only.
 * Never writes to the database.
 *
 *   npx ts-node -r tsconfig-paths/register scripts/pipeline-functional-probe.ts
 */
import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';
import { OfferValidator } from '@/validation/offer-validator';
import { determineLocationScope } from '@/domain/location-scope';
import { LocationScope } from '@/domain/enums';
import { GeocodingVerifier } from '@/geo/geocoding-verifier';
import { parsePeriod } from '@/parsing/period/period-engine';
import type { Offer } from '@/domain/offers';

const ROOT = path.resolve(__dirname, '../..');
const OUT_DIR = path.join(ROOT, 'reports', 'pipeline-functional-test');
const DRY_ROOT = path.join(ROOT, 'output', 'dry-runs');
const PERIOD_FIXTURE = path.join(ROOT, 'tests', 'unit', 'parsing', 'period', 'fixtures', 'single-pass-periods.json');
const HOLDOUT = path.join(ROOT, 'tests', 'fixtures', '100-holdout-offers.json');

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}

function latestDryRun(bank: string): string | null {
  const bankDir = path.join(DRY_ROOT, bank);
  if (!fs.existsSync(bankDir)) return null;
  const stamps = fs
    .readdirSync(bankDir)
    .filter((d) => fs.existsSync(path.join(bankDir, d, 'manifest.json')))
    .sort()
    .reverse();
  return stamps[0] ? path.join(bankDir, stamps[0]) : null;
}

function fieldCoverage(offers: Offer[]) {
  const n = offers.length || 1;
  const has = (pred: (o: Offer) => boolean) =>
    Math.round((offers.filter(pred).length / n) * 1000) / 10;
  return {
    total: offers.length,
    withTitlePct: has((o) => !!o.title?.trim()),
    withMerchantPct: has((o) => !!o.merchant?.name?.trim()),
    withDiscountOrTypePct: has(
      (o) =>
        o.offer?.discountPercentage != null ||
        (o.offer?.description?.length ?? 0) > 0 ||
        (o.installmentPlans?.length ?? 0) > 0
    ),
    withValidToPct: has((o) => o.validityPeriods?.some((p) => !!p.validTo) ?? false),
    withLocationSignalPct: has(
      (o) =>
        !!o.merchant?.location ||
        (o.merchant?.addresses?.length ?? 0) > 0 ||
        (o.offer?.generalTerms?.length ?? 0) > 0
    ),
  };
}

function sampleOfferGaps(offers: Offer[], limit = 5) {
  const gaps: Array<{ uniqueId: string; title: string; missing: string[] }> = [];
  for (const o of offers) {
    const missing: string[] = [];
    if (!o.title?.trim()) missing.push('title');
    if (!o.merchant?.name?.trim()) missing.push('merchant');
    if (o.offer?.discountPercentage == null && !(o.offer?.description?.trim())) missing.push('discount/description');
    if (!o.validityPeriods?.some((p) => p.validTo)) missing.push('validTo');
    if (
      !o.merchant?.location &&
      !(o.merchant?.addresses?.length) &&
      !(o.offer?.generalTerms?.length)
    ) {
      missing.push('locationSignal');
    }
    if (missing.length) {
      gaps.push({ uniqueId: o.uniqueId, title: o.title?.slice(0, 80) ?? '', missing });
      if (gaps.length >= limit) break;
    }
  }
  return gaps;
}

function analyzeBanks() {
  const banks = [
    'boc',
    'combank',
    'dfcc',
    'hnb',
    'ndb',
    'nsb',
    'pabc',
    'peoples',
    'sampath',
    'seylan',
  ];
  const rows: unknown[] = [];
  for (const bank of banks) {
    const dir = latestDryRun(bank);
    if (!dir) {
      rows.push({ bank, status: 'NO_DRY_RUN_ARTIFACT' });
      continue;
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    const normalizedPath = path.join(dir, 'normalized-offers.json');
    const offers: Offer[] = fs.existsSync(normalizedPath)
      ? JSON.parse(fs.readFileSync(normalizedPath, 'utf8'))
      : [];
    const coverage = fieldCoverage(offers.slice(0, 200));
    const quality = fs.existsSync(path.join(dir, 'quality-report.json'))
      ? JSON.parse(fs.readFileSync(path.join(dir, 'quality-report.json'), 'utf8'))
      : null;
    rows.push({
      bank,
      artifactDir: path.relative(ROOT, dir),
      timestamp: manifest.timestamp,
      counts: manifest.counts,
      sampleCoverageFirst200: coverage,
      sampleGaps: sampleOfferGaps(offers, 5),
      qualityTopReasons: quality?.topRejectionReasons ?? quality?.rejectionReasons ?? null,
    });
  }
  return rows;
}

function analyzeDates() {
  const fixtures = JSON.parse(fs.readFileSync(PERIOD_FIXTURE, 'utf8')) as Array<{
    id: string;
    bank: string;
    text: string;
    apiTo?: string;
    today: string;
    fallbackYear: number;
    expect: Array<{ validTo: string; periodType: string }>;
  }>;

  const results = fixtures.map((fx) => {
    try {
      const periods = parsePeriod(fx.text, {
        today: fx.today,
        fallbackYear: fx.fallbackYear,
        apiTo: fx.apiTo,
      });
      const got = periods.map((p) => ({
        validTo: p.validTo ?? null,
        periodType: String(p.periodType ?? '').toLowerCase(),
      }));
      const ok =
        got.length === fx.expect.length &&
        fx.expect.every((e, i) => got[i]?.validTo === e.validTo && got[i]?.periodType === e.periodType.toLowerCase());
      return { id: fx.id, bank: fx.bank, ok, expect: fx.expect, got };
    } catch (err) {
      return {
        id: fx.id,
        bank: fx.bank,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  // Extra Sri Lankan formats often seen in bank copy
  const extras = [
    { id: 'extra-till-st', text: 'Period: Till 31st December 2026', today: '2026-06-01', year: 2026, expectTo: '2026-12-31' },
    { id: 'extra-from-to', text: 'Valid from 01st Jan 2026 to 30th June 2026', today: '2026-02-01', year: 2026, expectTo: '2026-06-30' },
    { id: 'extra-weekend', text: 'Valid on weekends only until 31 Dec 2026', today: '2026-06-01', year: 2026, expectTo: '2026-12-31' },
    { id: 'extra-inverted', text: 'From 31st December 2026 to 01st January 2026', today: '2026-06-01', year: 2026, expectTo: null as string | null },
  ];
  const extraResults = extras.map((fx) => {
    try {
      const periods = parsePeriod(fx.text, {
        today: fx.today,
        fallbackYear: fx.year,
      });
      const tos = periods.map((p) => p.validTo).filter(Boolean) as string[];
      const ok =
        fx.expectTo == null
          ? !tos.includes('2026-01-01') || periods.every((p) => !p.validFrom || !p.validTo || p.validFrom <= (p.validTo as string))
          : tos.includes(fx.expectTo);
      return { id: fx.id, ok, got: tos, text: fx.text };
    } catch (err) {
      return { id: fx.id, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  return {
    fixturePass: results.filter((r) => r.ok).length,
    fixtureTotal: results.length,
    fixtures: results,
    extras: extraResults,
  };
}

function analyzeGeo() {
  const cases = [
    {
      id: 'online-app',
      input: {
        merchantName: 'PickMe',
        title: '10% off on PickMe app',
        description: 'Online bookings only',
        addresses: [] as string[],
        generalTerms: ['Valid for online transactions only'],
      },
      expectScope: LocationScope.ONLINE,
    },
    {
      id: 'nationwide',
      input: {
        merchantName: 'Cargills Food City',
        title: '5% off islandwide',
        description: 'Valid at all outlets islandwide',
        addresses: [] as string[],
        generalTerms: ['Valid at all outlets islandwide'],
      },
      expectScope: LocationScope.NATIONWIDE,
    },
    {
      id: 'selected-outlets',
      input: {
        merchantName: 'AMANTE',
        title: '25% Off',
        description: 'Valid at below outlets only',
        addresses: [
          'Shop GS06, Racecourse Mall, Colombo 7',
          'No. 15, Marino Mall, Colombo 03',
        ],
        generalTerms: ['Valid at below outlets only'],
      },
      expectScope: LocationScope.SELECTED_OUTLETS,
    },
  ];

  const scopes = cases.map((c) => {
    const result = determineLocationScope(c.input);
    return {
      id: c.id,
      scope: result.scope,
      expectScope: c.expectScope,
      ok: result.scope === c.expectScope,
      explanation: result.explanation,
    };
  });

  const pinChecks = [
    {
      id: 'nationwide-no-exact-pin',
      scope: LocationScope.NATIONWIDE,
      expectExact: false,
    },
    {
      id: 'online-no-exact-pin',
      scope: LocationScope.ONLINE,
      expectExact: false,
    },
    {
      id: 'explicit-branch-may-pin',
      scope: LocationScope.EXPLICIT_BRANCH,
      expectExact: true,
    },
  ].map((c) => {
    const verified = GeocodingVerifier.verifyResult(
      {
        success: true,
        searchAddress: 'Galle Road, Colombo 03',
        formattedAddress: 'Cargills, Galle Road, Colombo, Sri Lanka',
        latitude: 6.908,
        longitude: 79.851,
        types: ['establishment', 'store'],
        timestamp: new Date().toISOString(),
        source: 'geocoding_api',
      },
      'Galle Road, Colombo 03',
      'EXACT_ADDRESS',
      c.scope
    );
    return {
      id: c.id,
      scope: c.scope,
      isVerifiedExactPin: verified.isVerifiedExactPin,
      ok: verified.isVerifiedExactPin === c.expectExact,
    };
  });

  return { scopes, pinChecks };
}

function analyzeRules() {
  const holdout = JSON.parse(fs.readFileSync(HOLDOUT, 'utf8')) as Array<{
    bank: string;
    candidateOffer: Offer;
  }>;
  const validator = new OfferValidator();
  const reasonCounts = new Map<string, number>();
  let pass = 0;
  let fail = 0;
  const byBank = new Map<string, { pass: number; fail: number }>();

  for (const row of holdout.slice(0, 100)) {
    const offer = row.candidateOffer;
    const bank = row.bank || offer.source || 'unknown';
    const result = validator.validate(offer as never);
    const bucket = byBank.get(bank) ?? { pass: 0, fail: 0 };
    if (result.valid) {
      pass += 1;
      bucket.pass += 1;
    } else {
      fail += 1;
      bucket.fail += 1;
      for (const err of result.errors ?? []) {
        const key = String((err as { code?: string; message?: string }).code ?? (err as { message?: string }).message ?? 'UNKNOWN');
        reasonCounts.set(key, (reasonCounts.get(key) ?? 0) + 1);
      }
    }
    byBank.set(bank, bucket);
  }

  const topReasons = [...reasonCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([reason, count]) => ({ reason, count }));

  return {
    sampleSize: Math.min(100, holdout.length),
    pass,
    fail,
    byBank: Object.fromEntries(byBank),
    topReasons,
  };
}

function main() {
  ensureDir(OUT_DIR);
  const report = {
    generatedAt: new Date().toISOString(),
    isolation: 'OFFLINE_DRY_RUN_ARTIFACTS_AND_FIXTURES_ONLY',
    databaseNote: 'Live DATABASE_URL points at Neon — this probe does not write.',
    banks: analyzeBanks(),
    dates: analyzeDates(),
    geo: analyzeGeo(),
    rules: analyzeRules(),
  };
  const outPath = path.join(OUT_DIR, 'probe-results.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ wrote: path.relative(ROOT, outPath), banks: report.banks.length, dates: report.dates, rules: { pass: report.rules.pass, fail: report.rules.fail } }, null, 2));
}

main();

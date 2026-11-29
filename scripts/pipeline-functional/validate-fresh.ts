#!/usr/bin/env ts-node
/** Rule-validate a sample of fresh dry-run normalized offers. Offline / no DB writes. */
import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';
import { OfferValidator } from '@/validation/offer-validator';
import type { Offer } from '@/domain/offers';

const ROOT = path.resolve(__dirname, '../..');
const DRY = path.join(ROOT, 'output', 'dry-runs');
const OUT = path.join(ROOT, 'reports', 'pipeline-functional-test', 'fresh-rule-validation.json');
const banks = ['boc', 'combank', 'dfcc', 'hnb', 'ndb', 'nsb', 'pabc', 'peoples', 'sampath', 'seylan'];
const validator = new OfferValidator();
const reasonCounts = new Map<string, number>();
let pass = 0;
let fail = 0;
const byBank: Record<string, { pass: number; fail: number; sampled: number }> = {};

for (const bank of banks) {
  const bankDir = path.join(DRY, bank);
  const stamps = fs
    .readdirSync(bankDir)
    .filter((d) => fs.existsSync(path.join(bankDir, d, 'normalized-offers.json')))
    .sort()
    .reverse();
  const latest = stamps[0];
  const offers = JSON.parse(
    fs.readFileSync(path.join(bankDir, latest, 'normalized-offers.json'), 'utf8')
  ) as Offer[];
  const sample = offers.slice(0, 25);
  byBank[bank] = { pass: 0, fail: 0, sampled: sample.length };
  for (const offer of sample) {
    const result = validator.validate(offer);
    if (result.valid) {
      pass += 1;
      byBank[bank].pass += 1;
    } else {
      fail += 1;
      byBank[bank].fail += 1;
      for (const err of result.errors ?? []) {
        const key = String(err.message ?? 'UNKNOWN');
        // collapse expiry noise
        const norm = key.startsWith('Offer is fully expired')
          ? 'Offer is fully expired'
          : key;
        reasonCounts.set(norm, (reasonCounts.get(norm) ?? 0) + 1);
      }
    }
  }
}

const payload = {
  generatedAt: new Date().toISOString(),
  samplePerBank: 25,
  pass,
  fail,
  byBank,
  topReasons: [...reasonCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([reason, count]) => ({ reason, count })),
};
fs.writeFileSync(OUT, JSON.stringify(payload, null, 2));
console.log(JSON.stringify(payload, null, 2));

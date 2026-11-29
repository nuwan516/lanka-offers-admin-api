#!/usr/bin/env ts-node
/** Extra date/geo checks for pipeline functional report. Offline only. */
import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';
import { parsePeriod } from '@/parsing/period/period-engine';
import { determineLocationScope } from '@/domain/location-scope';
import { LocationScope } from '@/domain/enums';
import { GeoCache } from '@/infrastructure/cache/geo-cache';

const OUT = path.resolve(__dirname, '../../reports/pipeline-functional-test/geo-date-extras.json');

const weekend = parsePeriod('Valid on weekends only until 31 Dec 2026', {
  today: '2026-06-01',
  fallbackYear: 2026,
});

const scopes = [
  {
    id: 'online',
    input: {
      merchantName: 'PickMe',
      title: '10% off on PickMe app',
      description: 'Online bookings only',
      addresses: [] as string[],
      terms: ['Valid for online transactions only'],
    },
  },
  {
    id: 'nationwide',
    input: {
      merchantName: 'Cargills Food City',
      title: '5% off islandwide',
      description: 'Valid at all outlets islandwide',
      addresses: [] as string[],
      terms: ['Valid at all outlets islandwide'],
    },
  },
  {
    id: 'selected-listed',
    input: {
      merchantName: 'AMANTE',
      title: '25% Off',
      description: 'Valid at below outlets only',
      addresses: ['Shop GS06, Racecourse Mall, Colombo 7', 'No. 15, Marino Mall, Colombo 03'],
      terms: ['Valid at below outlets only'],
    },
  },
  {
    id: 'explicit-branch',
    input: {
      merchantName: 'Barefoot',
      title: '15% off at Barefoot',
      description: 'Valid at Barefoot Gallery Cafe',
      addresses: ['704 Galle Road, Colombo 03'],
      terms: [] as string[],
    },
  },
].map((c) => {
  const r = determineLocationScope(c.input);
  return {
    id: c.id,
    scope: r.scope,
    isGeocodableToCoordinates: r.isGeocodableToCoordinates,
    addressPrecision: r.addressPrecision ?? null,
    explanation: r.explanation,
    inventsPinRisk:
      (r.scope === LocationScope.ONLINE ||
        r.scope === LocationScope.NATIONWIDE ||
        r.scope === LocationScope.SELECTED_OUTLETS ||
        r.scope === LocationScope.MULTIPLE_BRANCHES) &&
      r.isGeocodableToCoordinates === true,
  };
});

const addresses = [
  '704 Galle Road, Colombo 03, Sri Lanka',
  'One Galle Face Mall, Colombo',
  'Racecourse Mall, Colombo 07',
  'This Is Not A Real Street 99999, Nowhereville',
];
const cache = new GeoCache({ cacheDir: './.geo-cache' });
const cacheHits = addresses.map((addr) => {
  const hit = cache.getGeocode(addr) as
    | { latitude?: number; longitude?: number; formattedAddress?: string }
    | null
    | undefined;
  return {
    address: addr,
    hit: !!hit,
    lat: hit?.latitude ?? null,
    lng: hit?.longitude ?? null,
    formatted: hit?.formattedAddress ?? null,
  };
});

const payload = {
  generatedAt: new Date().toISOString(),
  weekend,
  scopes,
  geoCacheProbe: cacheHits,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(payload, null, 2));
console.log(JSON.stringify(payload, null, 2));

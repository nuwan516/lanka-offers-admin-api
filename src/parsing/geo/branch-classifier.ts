import { LocationType, LocationClassification, LocationData } from '@/domain/geo';
import { matchChain } from '@/domain/reference/chains';
import { buildAddress } from '@/parsing/geo/branch-parser';
import { SRI_LANKAN_CITIES } from '@/domain/reference/cities';

// ─── Online merchant patterns ─────────────────────────────────────────────────

const ONLINE_PATTERNS = /\b(?:uber(?:\s*eats)?|daraz|pickme(?:\s*food)?|food\s*panda|shopee|lazada)\b/i;

/** A location/address field that is only a URL or bare domain, not a street. */
function isWebOnlyLocation(value: string): boolean {
  const t = value.trim();
  if (!t || /\s/.test(t)) return false;
  return (
    /^https?:\/\//i.test(t) ||
    /^www\./i.test(t) ||
    /^[\w.-]+\.(?:lk|com|net|org|io)(?:\/\S*)?$/i.test(t)
  );
}

function hasPhysicalAddressText(value: string): boolean {
  return /\b(?:Road|Street|Lane|Avenue|Mawatha|Rd|St)\b/i.test(value) || /\bNo\.?\s*\d+/i.test(value);
}

// ─── "All outlets" pattern ────────────────────────────────────────────────────

const ALL_OUTLETS_PATTERN = /\ball\s+(?:outlets?|branches)\b/i;

function buildChainQuery(merchantName: string, addr: string): string {
  if (merchantName && !addr.toLowerCase().includes(merchantName.toLowerCase())) {
    return `${merchantName}, ${addr}`;
  }
  return addr;
}

// ─── City extraction helper for concatenated city lists ─────────────────────

export function extractCitiesFromLocationString(text: string): string[] {
  if (!text) return [];
  // Strip bank names to prevent "Hatton National Bank" matching "hatton"
  const clean = text
    .replace(/\b(?:Hatton\s+National\s+Bank|Bank\s+of\s+Ceylon|Commercial\s+Bank|People'?s\s+Bank|HNB|BOC|NDB|DFCC|PABC|NSB)\b/gi, ' ')
    .replace(/https?:\/\/[^\s]+/gi, ' ')
    .replace(/[,\-–—/|&]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  const tokens = clean.split(' ');
  const matched: string[] = [];

  let i = 0;
  while (i < tokens.length) {
    if (i + 1 < tokens.length) {
      const two = `${tokens[i]} ${tokens[i + 1]}`;
      if (SRI_LANKAN_CITIES.includes(two)) {
        const canonical = two
          .split(' ')
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ');
        if (!matched.includes(canonical)) matched.push(canonical);
        i += 2;
        continue;
      }
    }
    if (SRI_LANKAN_CITIES.includes(tokens[i])) {
      const canonical = tokens[i].charAt(0).toUpperCase() + tokens[i].slice(1);
      if (!matched.includes(canonical)) matched.push(canonical);
      i += 1;
      continue;
    }
    i += 1;
  }
  return matched;
}

// ─── Classifier ───────────────────────────────────────────────────────────────

/**
 * Classify an offer's location data into one of five location types:
 *
 * - SINGLE  → one physical address → one Geocoding API call
 * - LISTED  → multiple explicit branches → batch Geocoding
 * - CHAIN   → known chain or "All Outlets" → Places Text Search
 * - ONLINE  → URL / known online merchant → no geocoding
 * - NONE    → no usable location data
 *
 * This is a pure function — no side effects, fully testable.
 */
export function classify(locData: LocationData): LocationClassification {
  const {
    merchantName,
    city,
    location,
    address,
    addresses,
    branches,
  } = locData;

  const name = (merchantName ?? '').trim();

  // ── 1. Pre-parsed branches (adapter already split them) ──────────────────
  if (branches && branches.length > 0) {
    if (branches.length === 1) {
      return { type: LocationType.SINGLE, addresses: branches, chainQuery: null, merchantForSearch: name };
    }
    return { type: LocationType.LISTED, addresses: branches, chainQuery: null, merchantForSearch: name };
  }

  // ── 1b. Concatenated town splitting: when multiple distinct cities are listed in location/address ──
  if (!addresses || addresses.length <= 1) {
    const rawCandidate = location ?? address ?? (addresses && addresses.length === 1 ? addresses[0] : null);
    if (rawCandidate) {
      const detectedCities = extractCitiesFromLocationString(rawCandidate);
      if (detectedCities.length > 1) {
        const splitBranches = detectedCities.map((c) => `${c}, Sri Lanka`);
        return { type: LocationType.LISTED, addresses: splitBranches, chainQuery: null, merchantForSearch: name };
      }
    }
  }

  // ── 2. ONLINE: URL location, domain-style name, campaign, or known
  //      online-only merchant — none of these have a geocodable venue ────────
  const addressBlobs = [address ?? '', ...(addresses ?? []), ...(branches ?? [])];
  const hasPhysicalAddress = addressBlobs.some((a) => hasPhysicalAddressText(a));
  const webOnlyLocation =
    !hasPhysicalAddress &&
    (isWebOnlyLocation(location ?? '') || isWebOnlyLocation(address ?? ''));
  const webOnlyOfferCopy =
    !hasPhysicalAddress &&
    !location &&
    !city &&
    !address &&
    (!addresses || addresses.length === 0) &&
    /\b(?:https?:\/\/|www\.)(?!(?:hnb|dfcc|sampath|combank|boc|nsb|seylan|peoplesbank|pabcbank|ndbbank|visa|mastercard)\.)[a-z0-9][a-z0-9.-]*\.(?:lk|com|co|net|org|io)\b/i.test(
      locData.promotionDetails ?? '',
    );
  if (
    (location ?? '').startsWith('http') ||
    (name ?? '').startsWith('www.') ||
    /\.(?:lk|com|net|org)\b/i.test(name) ||           // "BuyMe.lk", "crazyjets.com"
    /\b(?:visa|mastercard)\b.*\boffers?\b/i.test(name) || // "Visa Concierge Offers 2026"
    ONLINE_PATTERNS.test(name) ||
    webOnlyLocation ||
    webOnlyOfferCopy
  ) {
    return { type: LocationType.ONLINE, addresses: [], chainQuery: null, merchantForSearch: name };
  }

  // ── 3. CHAIN: "All Outlets" / "All Branches" in location ────────────────
  if (ALL_OUTLETS_PATTERN.test(location ?? '')) {
    // But verify it doesn't also contain a "selected" restriction
    if (!/selected|participating/i.test(location ?? '')) {
      const chain = matchChain(name);
      const chainQuery = chain ? chain.query : `${name} Sri Lanka`;
      // Island-wide / all-outlets is coverage, not a confirmed branch list.
      return {
        type: LocationType.CHAIN,
        addresses: [],
        chainQuery,
        merchantForSearch: name,
        emitConfirmedCoordinates: false,
      };
    }
  }

  // ── Selected outlets restriction: NEVER expand to all chain branches ───
  // Knowledge of merchant branches does NOT prove the offer applies to all of them.
  if (
    /selected\s+(?:outlets?|branches?|stores?)|participating\s+(?:outlets?|branches?|stores?)/i.test(location ?? '') ||
    /selected\s+(?:outlets?|branches?|stores?)|participating\s+(?:outlets?|branches?|stores?)/i.test(locData.promotionDetails ?? '')
  ) {
    return { type: LocationType.NONE, addresses: [], chainQuery: null, merchantForSearch: name };
  }

  // ── 4. CHAIN: known chain with no specific address ───────────────────────
  const chain = matchChain(name);
  if (chain && !address && !city && (!addresses || addresses.length === 0)) {
    // A chain name alone does not prove every outlet participates.
    return {
      type: LocationType.CHAIN,
      addresses: [],
      chainQuery: chain.query,
      merchantForSearch: name,
      emitConfirmedCoordinates: false,
    };
  }

  // ── 5. NONE: absolutely nothing ─────────────────────────────────────────
  if (!name && !city && !address && !(addresses && addresses.length)) {
    return { type: LocationType.NONE, addresses: [], chainQuery: null, merchantForSearch: '' };
  }

  // ── 6. Pre-built addresses from adapter ─────────────────────────────────
  if (addresses && addresses.length === 1) {
    // A venue-name query ("Avani Kalutara Resort, Sri Lanka") sent to the
    // Geocoding API only returns the country centroid — Places Text Search
    // is the API that resolves business names.
    if (isVenueNameQuery(addresses[0])) {
      return {
        type: LocationType.CHAIN,
        addresses: [],
        chainQuery: buildChainQuery(name, addresses[0]),
        chainResultLimit: 3,
        merchantForSearch: name,
      };
    }
    // City-only + concrete merchant ("Nilantha Designers" + "Galle"):
    // Geocoding would return the city centroid and confirmation correctly
    // rejects that false-precision pin. Places with "Merchant, City" finds
    // the shop (e.g. 139 Main Street, Galle) — same path as Google Maps.
    if (name && isKnownCityOnlyAddress(addresses[0])) {
      return {
        type: LocationType.CHAIN,
        addresses: [],
        chainQuery: buildChainQuery(name, addresses[0]),
        chainResultLimit: 3,
        merchantForSearch: name,
      };
    }
    return { type: LocationType.SINGLE, addresses, chainQuery: null, merchantForSearch: name };
  }
  if (addresses && addresses.length > 1) {
    return { type: LocationType.LISTED, addresses, chainQuery: null, merchantForSearch: name };
  }

  // ── 7. Build address from parts ─────────────────────────────────────────
  const builtAddr = buildAddress({ merchantName: name, city, location, address });
  if (builtAddr) {
    if (isVenueNameQuery(builtAddr)) {
      return {
        type: LocationType.CHAIN,
        addresses: [],
        chainQuery: buildChainQuery(name, builtAddr),
        chainResultLimit: 3,
        merchantForSearch: name,
      };
    }
    if (name && isKnownCityOnlyAddress(builtAddr)) {
      return {
        type: LocationType.CHAIN,
        addresses: [],
        chainQuery: buildChainQuery(name, builtAddr),
        chainResultLimit: 3,
        merchantForSearch: name,
      };
    }
    return { type: LocationType.SINGLE, addresses: [builtAddr], chainQuery: null, merchantForSearch: name };
  }

  return { type: LocationType.NONE, addresses: [], chainQuery: null, merchantForSearch: name };
}

/**
 * True when the "address" is really a business/venue name rather than a
 * street address or bare city — no street number, no road word, and the
 * leading part is not a known Sri Lankan city.
 */
function isVenueNameQuery(addr: string): boolean {
  const withoutCountry = addr.replace(/,\s*Sri\s+Lanka\s*$/i, '').trim();
  if (/\d/.test(withoutCountry)) return false; // street number / district number
  if (/\b(?:road|street|lane|place|avenue|mawatha|junction|rd|st|floor)\b/i.test(withoutCountry)) return false;
  if (isKnownCityOnlyAddress(addr)) return false;
  return withoutCountry.length > 0;
}

/** Bare known city/district (optionally ", Sri Lanka") — not a street address. */
function isKnownCityOnlyAddress(addr: string): boolean {
  const withoutCountry = addr.replace(/,\s*Sri\s+Lanka\s*$/i, '').trim();
  if (!withoutCountry) return false;
  if (/\d/.test(withoutCountry)) return false;
  if (/\b(?:road|street|lane|place|avenue|mawatha|junction|rd|st|floor)\b/i.test(withoutCountry)) {
    return false;
  }
  const parts = withoutCountry.split(',').map((p) => p.trim().toLowerCase()).filter(Boolean);
  return parts.length > 0 && parts.every((p) => SRI_LANKAN_CITIES.includes(p));
}

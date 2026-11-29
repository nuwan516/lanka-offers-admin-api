import { LocationType } from '@/domain/enums';

export { LocationType };

export type GeoSource = 'geocoding_api' | 'places_text_search';

export interface GeoResult {
  success: boolean;
  searchAddress: string;
  formattedAddress?: string;
  latitude?: number;
  longitude?: number;
  placeId?: string;
  types?: string[];
  error?: string;
  message?: string;
  timestamp: string;
  source: GeoSource;
  branchName?: string;
  rating?: number | null;
  userRatingsTotal?: number;
  businessStatus?: string;
  /** False when coordinates must not be written as a confirmed branch pin. */
  confirmed?: boolean;
}

export interface ChainConfig {
  query: string;
  type: string;
}

/** Normalized location payload from a bank geo adapter. */
export interface LocationData {
  offerId: string;
  merchantName: string;
  /** A specific city name if available, e.g. "Colombo 03" */
  city: string | null;
  /** A single-line location string (venue name, city, etc.) */
  location: string | null;
  /** A full street address if available */
  address: string | null;
  /** Pre-parsed list of address strings (ready to geocode) */
  addresses: string[];
  /** Pre-parsed individual branch addresses */
  branches: string[];
  phone: string | null;
  promotionDetails: string | null;
}

// ─── Classification Result ────────────────────────────────────────────────────

export interface LocationClassification {
  type: LocationType;
  /** For SINGLE / LISTED: the addresses to geocode. */
  addresses: string[];
  /** For CHAIN: the Places API search query. */
  chainQuery: string | null;
  /**
   * Cap on Places results to keep. Venue-name queries (a single hotel routed
   * through Places because Geocoding can't resolve business names) should keep
   * only the top few relevance-ranked hits; true chains keep everything.
   */
  chainResultLimit?: number;
  /**
   * False for island-wide "all outlets" and for a chain name with no listed
   * branch. Those lookups must not create confirmed branch coordinates.
   * Venue-name Places lookups leave this unset and confirm each result.
   */
  emitConfirmedCoordinates?: boolean;
  merchantForSearch: string;
}

// ─── Geocoded Offer Row ───────────────────────────────────────────────────────

export interface GeocodedOfferRow {
  offerId: string;
  merchantName: string;
  locationType: LocationType;
  locations: GeoResult[];
}

// ─── Geo Engine Output ────────────────────────────────────────────────────────

export interface GeoOutputMetadata {
  source: string;
  geocodedAt: string;
  totalOffers: number;
  locationTypes: Record<LocationType, number>;
  geocodedCount: number;
  totalLocations: number;
  duplicateRowsRemoved: number;
  apiStats: GeoSessionStats;
  dryRun: boolean;
}

export interface GeoOutput {
  metadata: GeoOutputMetadata;
  offers: GeocodedOfferRow[];
}

// ─── API Stats ────────────────────────────────────────────────────────────────

export interface GeoSessionStats {
  geocodeCached: number;
  geocodeNew: number;
  geocodeFailed: number;
  placesCached: number;
  placesNew: number;
}

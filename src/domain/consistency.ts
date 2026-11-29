/**
 * Cross-field consistency rules for geo and offer proposals.
 * Call from LLM schema validation, geo correction, and proposal mappers.
 */

import {
  type AddressQuality,
  type CardNetwork,
  type CardType,
  type GeoValidationDecision,
  type OfferQualityGateStatus,
  type OfferType,
  type OfferValidationDecision,
  LocationScope,
  clampDiscountPercentage,
  deriveOfferType,
  filterKnownCardNetworks,
  filterKnownCardTypes,
  normalizeLocationScopeAlias,
} from '@/domain/enums';

export interface ConsistencyResult {
  ok: boolean;
  errors: string[];
}

function fail(...errors: string[]): ConsistencyResult {
  return { ok: false, errors };
}

function ok(): ConsistencyResult {
  return { ok: true, errors: [] };
}

export function mergeConsistency(...results: ConsistencyResult[]): ConsistencyResult {
  const errors = results.flatMap((r) => r.errors);
  return errors.length === 0 ? ok() : fail(...errors);
}

/** YYYY-MM-DD that is a real calendar date (rejects 2026-13-45). */
export function isValidCalendarDate(value: string | null | undefined): boolean {
  if (value == null) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function validateCalendarDates(fields: {
  validFrom?: string | null;
  validTo?: string | null;
}): ConsistencyResult {
  const errors: string[] = [];
  if (fields.validFrom != null && !isValidCalendarDate(fields.validFrom)) {
    errors.push(`validFrom is not a real calendar date: "${fields.validFrom}"`);
  }
  if (fields.validTo != null && !isValidCalendarDate(fields.validTo)) {
    errors.push(`validTo is not a real calendar date: "${fields.validTo}"`);
  }
  return errors.length === 0 ? ok() : fail(...errors);
}

const PROHIBITED_COORD_KEYS = ['latitude', 'longitude', 'lat', 'lng', 'coords'] as const;
const PROHIBITED_FINANCIAL_KEYS = [
  'discountPercentage',
  'minSpend',
  'maxDiscount',
  'validUntil',
  'cardType',
] as const;

/** Explicit CRITICAL guards even when .strict() already rejects extras. */
export function rejectProhibitedGeoFields(raw: Record<string, unknown>): ConsistencyResult {
  const errors: string[] = [];
  if (PROHIBITED_COORD_KEYS.some((k) => k in raw)) {
    errors.push('CRITICAL: LLM output contained prohibited coordinate fields');
  }
  if (PROHIBITED_FINANCIAL_KEYS.some((k) => k in raw)) {
    errors.push('CRITICAL: LLM output attempted to modify financial, card, or validity fields');
  }
  return errors.length === 0 ? ok() : fail(...errors);
}

export function validateEvidenceIds(
  citedIds: string[],
  availableEvidenceIds: string[],
  pathPrefix = 'evidence'
): ConsistencyResult {
  const valid = new Set(availableEvidenceIds);
  const errors: string[] = [];
  for (const id of citedIds) {
    if (!valid.has(id)) {
      errors.push(`${pathPrefix} cited nonexistent evidenceId: "${id}"`);
    }
  }
  return errors.length === 0 ? ok() : fail(...errors);
}

export interface GeoProposalConsistencyInput {
  decision: GeoValidationDecision;
  locationScope: string;
  addressQuality: AddressQuality;
  proposedAddresses: Array<{ address: string; evidenceIds: string[] }>;
  needsGeocoding: boolean;
  needsHumanReview: boolean;
  availableEvidenceIds: string[];
}

export function validateGeoProposalConsistency(
  input: GeoProposalConsistencyInput
): ConsistencyResult {
  const errors: string[] = [];
  const scope = normalizeLocationScopeAlias(input.locationScope);
  const nonPhysicalQuality =
    input.addressQuality === 'ONLINE_ONLY' ||
    input.addressQuality === 'AREA_ONLY' ||
    input.addressQuality === 'INVALID' ||
    input.addressQuality === 'AMBIGUOUS';
  const nonPhysicalScope =
    scope === LocationScope.ONLINE ||
    scope === LocationScope.NATIONWIDE ||
    scope === LocationScope.UNRESOLVED ||
    scope === LocationScope.SELECTED_OUTLETS ||
    scope === LocationScope.DISTRICT_REGION;

  // ACCEPT/CORRECT with empty proposed addresses → reject (except non-physical scopes/qualities).
  if (
    (input.decision === 'ACCEPT' || input.decision === 'CORRECT') &&
    input.proposedAddresses.length === 0 &&
    !nonPhysicalScope &&
    !nonPhysicalQuality
  ) {
    errors.push(`${input.decision} with empty proposedAddresses is rejected`);
  }

  if (scope === LocationScope.ONLINE && input.addressQuality === 'EXACT_ADDRESS') {
    errors.push('ONLINE scope + EXACT_ADDRESS quality is rejected');
  }

  if (input.decision === 'ACCEPT' && input.needsHumanReview) {
    errors.push('ACCEPT + needsHumanReview true is rejected');
  }

  if (input.addressQuality === 'AREA_ONLY' && input.needsGeocoding) {
    errors.push('CRITICAL: AREA_ONLY address cannot request exact geocoding');
  }

  if (scope === LocationScope.ONLINE && input.proposedAddresses.length > 0) {
    errors.push('ONLINE location scope cannot have physical proposed addresses');
  }

  for (let i = 0; i < input.proposedAddresses.length; i++) {
    const item = input.proposedAddresses[i];
    const ev = validateEvidenceIds(
      item.evidenceIds,
      input.availableEvidenceIds,
      `proposedAddresses[${i}]`
    );
    errors.push(...ev.errors);
  }

  return errors.length === 0 ? ok() : fail(...errors);
}

export interface DerivedQualityGate {
  status: OfferQualityGateStatus;
  overallScore: number;
  criticalFieldsSupported: boolean;
  hasUnsupportedClaims: boolean;
  reasons: string[];
  isGenuinePromo: boolean;
}

export function deriveQualityGate(input: {
  decision: OfferValidationDecision;
  overallScore?: number | null;
  unresolvedIssues?: string[];
  detailedIssues?: Array<{ severity?: string; description: string }>;
}): DerivedQualityGate {
  const unresolved = input.unresolvedIssues ?? [];
  const detailed = input.detailedIssues ?? [];
  const hasCritical = detailed.some((i) => i.severity === 'CRITICAL');
  const hasHigh = detailed.some((i) => i.severity === 'HIGH');
  const hasUnsupportedClaims =
    unresolved.length > 0 ||
    detailed.some((i) => i.severity === 'HIGH' || i.severity === 'CRITICAL');

  let status: OfferQualityGateStatus;
  if (input.decision === 'REVIEW_REQUIRED' || hasCritical) {
    status = hasCritical ? 'INVALID' : 'REVIEW_REQUIRED';
  } else if (input.decision === 'CORRECT' && (unresolved.length > 0 || hasHigh)) {
    status = 'PARTIALLY_VALIDATED';
  } else if (input.decision === 'ACCEPT' || input.decision === 'CORRECT') {
    status = unresolved.length > 0 ? 'PARTIALLY_VALIDATED' : 'VALIDATED';
  } else {
    status = 'REVIEW_REQUIRED';
  }

  const criticalFieldsSupported =
    status === 'VALIDATED' || status === 'PARTIALLY_VALIDATED';

  const isGenuinePromo = status !== 'INVALID' && input.decision !== 'REVIEW_REQUIRED'
    ? unresolved.length === 0 || !hasCritical
    : status === 'VALIDATED' || status === 'PARTIALLY_VALIDATED';

  let overallScore =
    input.overallScore != null && !Number.isNaN(input.overallScore)
      ? Math.min(100, Math.max(0, input.overallScore))
      : null;

  if (overallScore == null) {
    if (status === 'VALIDATED' && input.decision === 'ACCEPT') overallScore = 95;
    else if (status === 'VALIDATED') overallScore = 90;
    else if (status === 'PARTIALLY_VALIDATED') overallScore = 75;
    else if (status === 'INVALID') overallScore = 20;
    else overallScore = 65;
  }

  const reasons: string[] =
    unresolved.length > 0
      ? [...unresolved]
      : detailed.length > 0
        ? detailed.map((i) => i.description)
        : input.decision === 'ACCEPT'
          ? ['Offer validated against source evidence']
          : input.decision === 'CORRECT'
            ? ['Targeted field corrections validated']
            : ['Manual review required'];

  return {
    status,
    overallScore,
    criticalFieldsSupported,
    hasUnsupportedClaims,
    reasons,
    isGenuinePromo: Boolean(isGenuinePromo && status !== 'INVALID'),
  };
}

export function sanitizeCardEligibility(input: {
  cardTypes?: unknown[];
  networks?: unknown[];
}): { cardTypes: CardType[]; networks: CardNetwork[] } {
  return {
    cardTypes: filterKnownCardTypes(input.cardTypes ?? []),
    networks: filterKnownCardNetworks(input.networks ?? []),
  };
}

export function sanitizeOfferType(signals: {
  isInstallment?: boolean;
  discountPercentage?: number | null;
  flatDiscountAmount?: number | null;
  cashbackAmount?: number | null;
  explicit?: OfferType | null;
}): OfferType {
  if (signals.explicit && signals.explicit !== 'PERCENTAGE_DISCOUNT') {
    return signals.explicit;
  }
  if (signals.explicit === 'PERCENTAGE_DISCOUNT' && signals.discountPercentage != null) {
    return 'PERCENTAGE_DISCOUNT';
  }
  return deriveOfferType(signals);
}

export { clampDiscountPercentage, normalizeLocationScopeAlias, deriveOfferType };

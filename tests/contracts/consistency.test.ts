import {
  deriveQualityGate,
  isValidCalendarDate,
  rejectProhibitedGeoFields,
  sanitizeCardEligibility,
  validateCalendarDates,
  validateEvidenceIds,
  validateGeoProposalConsistency,
} from '@/domain/consistency';
import { clampDiscountPercentage, deriveOfferType, normalizeLocationScopeAlias } from '@/domain/enums';

describe('domain consistency rules', () => {
  const available = ['ev-1', 'ev-2'];

  it('rejects ACCEPT/CORRECT with empty proposedAddresses for physical scopes', () => {
    const result = validateGeoProposalConsistency({
      decision: 'CORRECT',
      locationScope: 'EXPLICIT_BRANCH',
      addressQuality: 'EXACT_ADDRESS',
      proposedAddresses: [],
      needsGeocoding: true,
      needsHumanReview: false,
      availableEvidenceIds: available,
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('empty proposedAddresses'))).toBe(true);
  });

  it('allows ACCEPT ONLINE with empty proposedAddresses', () => {
    const result = validateGeoProposalConsistency({
      decision: 'ACCEPT',
      locationScope: 'ONLINE',
      addressQuality: 'ONLINE_ONLY',
      proposedAddresses: [],
      needsGeocoding: false,
      needsHumanReview: false,
      availableEvidenceIds: available,
    });
    expect(result.ok).toBe(true);
  });

  it('rejects ONLINE + EXACT_ADDRESS', () => {
    const result = validateGeoProposalConsistency({
      decision: 'ACCEPT',
      locationScope: 'ONLINE',
      addressQuality: 'EXACT_ADDRESS',
      proposedAddresses: [],
      needsGeocoding: false,
      needsHumanReview: false,
      availableEvidenceIds: available,
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('ONLINE scope + EXACT_ADDRESS'))).toBe(true);
  });

  it('rejects ACCEPT + needsHumanReview', () => {
    const result = validateGeoProposalConsistency({
      decision: 'ACCEPT',
      locationScope: 'EXPLICIT_BRANCH',
      addressQuality: 'EXACT_ADDRESS',
      proposedAddresses: [
        { address: 'No. 1 Galle Road, Colombo', evidenceIds: ['ev-1'] },
      ],
      needsGeocoding: true,
      needsHumanReview: true,
      availableEvidenceIds: available,
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('needsHumanReview'))).toBe(true);
  });

  it('rejects AREA_ONLY + needsGeocoding', () => {
    const result = validateGeoProposalConsistency({
      decision: 'ACCEPT',
      locationScope: 'DISTRICT_REGION',
      addressQuality: 'AREA_ONLY',
      proposedAddresses: [{ address: 'Colombo', evidenceIds: ['ev-1'] }],
      needsGeocoding: true,
      needsHumanReview: false,
      availableEvidenceIds: available,
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('AREA_ONLY'))).toBe(true);
  });

  it('rejects ONLINE + physical proposed addresses', () => {
    const result = validateGeoProposalConsistency({
      decision: 'ACCEPT',
      locationScope: 'ONLINE',
      addressQuality: 'ONLINE_ONLY',
      proposedAddresses: [
        { address: 'No. 1 Galle Road', evidenceIds: ['ev-1'] },
      ],
      needsGeocoding: false,
      needsHumanReview: false,
      availableEvidenceIds: available,
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('physical proposed addresses'))).toBe(true);
  });

  it('rejects nonexistent evidence IDs', () => {
    const result = validateEvidenceIds(['ev-999'], available);
    expect(result.ok).toBe(false);
  });

  it('rejects prohibited coordinate and financial fields', () => {
    expect(rejectProhibitedGeoFields({ latitude: 1 }).ok).toBe(false);
    expect(rejectProhibitedGeoFields({ discountPercentage: 10 }).ok).toBe(false);
    expect(rejectProhibitedGeoFields({ decision: 'ACCEPT' }).ok).toBe(true);
  });

  it('validates real calendar dates', () => {
    expect(isValidCalendarDate('2026-12-31')).toBe(true);
    expect(isValidCalendarDate('2026-13-45')).toBe(false);
    expect(validateCalendarDates({ validFrom: '2026-13-45' }).ok).toBe(false);
  });

  it('maps AREA_ONLY alias in one place', () => {
    expect(normalizeLocationScopeAlias('AREA_ONLY')).toBe('SELECTED_OUTLETS');
    expect(normalizeLocationScopeAlias('AREA_ONLY', { hasRegionEvidence: true })).toBe(
      'DISTRICT_REGION'
    );
    expect(normalizeLocationScopeAlias('ONLINE')).toBe('ONLINE');
  });

  it('does not invent card types or networks', () => {
    const sanitized = sanitizeCardEligibility({
      cardTypes: ['Credit Card', 'Gold', 'Debit Card'],
      networks: ['Visa', 'Foo'],
    });
    expect(sanitized.cardTypes).toEqual(['Credit Card', 'Debit Card']);
    expect(sanitized.networks).toEqual(['Visa']);
  });

  it('derives offerType without hard-coding PERCENTAGE_DISCOUNT', () => {
    expect(deriveOfferType({})).toBe('UNKNOWN');
    expect(deriveOfferType({ discountPercentage: 20 })).toBe('PERCENTAGE_DISCOUNT');
    expect(deriveOfferType({ isInstallment: true })).toBe('INSTALLMENT');
  });

  it('clamps discountPercentage to [0, 100]', () => {
    expect(clampDiscountPercentage(150)).toBe(100);
    expect(clampDiscountPercentage(-5)).toBe(0);
    expect(clampDiscountPercentage(25)).toBe(25);
  });

  it('derives quality gate flags from decision and issues', () => {
    const accept = deriveQualityGate({
      decision: 'ACCEPT',
      overallScore: 92,
      unresolvedIssues: [],
    });
    expect(accept.isGenuinePromo).toBe(true);
    expect(accept.criticalFieldsSupported).toBe(true);
    expect(accept.hasUnsupportedClaims).toBe(false);

    const review = deriveQualityGate({
      decision: 'REVIEW_REQUIRED',
      unresolvedIssues: ['Ambiguous merchant'],
      detailedIssues: [{ severity: 'HIGH', description: 'Ambiguous merchant' }],
    });
    expect(review.hasUnsupportedClaims).toBe(true);
    expect(review.status).toBe('REVIEW_REQUIRED');
    expect(review.reasons).toContain('Ambiguous merchant');
  });
});

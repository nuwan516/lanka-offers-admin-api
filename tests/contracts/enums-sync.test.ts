import { z } from 'zod';
import {
  ADDRESS_QUALITY_VALUES,
  CARD_NETWORK_VALUES,
  CARD_TYPE_VALUES,
  CHANGE_STATUSES,
  GEO_VALIDATION_DECISION_VALUES,
  LIFECYCLE_STATUSES,
  LOCATION_SCOPE_VALUES,
  LocationScope,
  OFFER_TYPE_VALUES,
  OFFER_VALIDATION_DECISION_VALUES,
} from '@/domain/enums';
import {
  AddressQualityEnum,
  GeoValidationDecisionEnum,
  LocationScopeEnum,
} from '@/validation/schemas/geo-validation.schema';
import {
  CardEligibilityProposalSchema,
  FinancialTermsProposalSchema,
  ValidationDecisionSchema,
} from '@/validation/schemas/offer-validation.schema';

describe('enum sync contracts', () => {
  it('LocationScope enum values match LOCATION_SCOPE_VALUES', () => {
    expect(Object.values(LocationScope).sort()).toEqual([...LOCATION_SCOPE_VALUES].sort());
  });

  it('geo Zod enums align with domain arrays', () => {
    for (const v of LOCATION_SCOPE_VALUES) {
      expect(LocationScopeEnum.safeParse(v).success).toBe(true);
    }
    expect(LocationScopeEnum.safeParse('AREA_ONLY').success).toBe(false);
    for (const v of ADDRESS_QUALITY_VALUES) {
      expect(AddressQualityEnum.safeParse(v).success).toBe(true);
    }
    for (const v of GEO_VALIDATION_DECISION_VALUES) {
      expect(GeoValidationDecisionEnum.safeParse(v).success).toBe(true);
    }
  });

  it('offer Zod enums align with domain offer types and decisions', () => {
    const offerTypeEnum = FinancialTermsProposalSchema.shape.offerType;
    for (const v of OFFER_TYPE_VALUES) {
      expect(offerTypeEnum.safeParse(v).success).toBe(true);
    }
    const decisionEnum = ValidationDecisionSchema.shape.decision;
    for (const v of OFFER_VALIDATION_DECISION_VALUES) {
      expect(decisionEnum.safeParse(v).success).toBe(true);
    }
  });

  it('card Zod enums align with domain card arrays', () => {
    const cardTypeEnum = CardEligibilityProposalSchema.shape.cardTypes.element;
    const networkEnum = CardEligibilityProposalSchema.shape.networks.element;
    for (const v of CARD_TYPE_VALUES) {
      expect(cardTypeEnum.safeParse(v).success).toBe(true);
    }
    for (const v of CARD_NETWORK_VALUES) {
      expect(networkEnum.safeParse(v).success).toBe(true);
    }
    expect(cardTypeEnum.safeParse('Prepaid Card').success).toBe(false);
    expect(networkEnum.safeParse('Discover').success).toBe(false);
    expect(LIFECYCLE_STATUSES).toContain('PUBLISHED');
    expect(CHANGE_STATUSES).toContain('NEW');
  });

  it('z.enum(Object.values(LocationScope)) parses canonical scopes', () => {
    const schema = z.enum(LOCATION_SCOPE_VALUES);
    expect(schema.parse('ONLINE')).toBe('ONLINE');
    expect(schema.safeParse('AREA_ONLY').success).toBe(false);
  });
});

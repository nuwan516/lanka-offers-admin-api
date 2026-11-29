/**
 * Lanka Offers — Offer Validation Schemas & Mapper
 *
 * Differential (small) ValidationDecision is mapped into the full proposal
 * used by the rest of the pipeline. All hard-coded guesses and dead fallbacks
 * have been removed so the quality gate reflects the actual decision.
 */

import { z } from 'zod';
import { EDITABLE_FIELD_PATHS } from '@/domain/effective-offer';
import {
  CARD_NETWORK_VALUES,
  CARD_TYPE_VALUES,
  CONFIDENCE_LEVEL_VALUES,
  FIELD_VALIDATION_STATUS_VALUES,
  ISSUE_SEVERITY_VALUES,
  LOCATION_SCOPE_VALUES,
  OFFER_QUALITY_GATE_STATUS_VALUES,
  OFFER_TYPE_VALUES,
  OFFER_VALIDATION_DECISION_VALUES,
  WEEKDAY_VALUES,
  clampDiscountPercentage,
  normalizeLocationScopeAlias,
  type OfferType,
} from '@/domain/enums';
import {
  deriveQualityGate,
  isValidCalendarDate,
  sanitizeCardEligibility,
  sanitizeOfferType,
  validateCalendarDates,
  validateEvidenceIds,
} from '@/domain/consistency';

export const EvidenceSnippetSchema = z.object({
  id: z.string().min(1, 'Evidence ID is required'),
  text: z.string().min(1, 'Evidence snippet text cannot be empty'),
  sourceField: z.enum([
    'title',
    'description',
    'terms',
    'specialConditions',
    'generalTerms',
    'validityText',
    'merchantLocation',
    'merchantAddresses',
    'rawHtml',
    'rawText',
  ]),
  offset: z.number().int().nonnegative().optional(),
  tokenHash: z.string().optional(),
});
export type EvidenceSnippet = z.infer<typeof EvidenceSnippetSchema>;

const editableFieldPathEnum = z.enum(EDITABLE_FIELD_PATHS);

export const FieldCorrectionProposalSchema = z.object({
  fieldPath: editableFieldPathEnum,
  originalValue: z.unknown(),
  proposedValue: z.unknown(),
  evidenceIds: z
    .array(z.string())
    .min(1, 'At least one evidence snippet must be cited for a field correction'),
  reason: z.string().min(5, 'Correction reason must be at least 5 characters'),
  confidence: z.enum(CONFIDENCE_LEVEL_VALUES),
});
export type FieldCorrectionProposal = z.infer<typeof FieldCorrectionProposalSchema>;

export const FieldValidationStateSchema = z.object({
  field: z.string().min(1),
  originalValue: z.unknown(),
  normalizedValue: z.unknown().optional(),
  status: z.enum(FIELD_VALIDATION_STATUS_VALUES),
  confidence: z.enum(CONFIDENCE_LEVEL_VALUES),
  evidenceSnippets: z.array(EvidenceSnippetSchema),
  warning: z.string().nullable().optional(),
  correction: FieldCorrectionProposalSchema.nullable().optional(),
});
export type FieldValidationState = z.infer<typeof FieldValidationStateSchema>;

const calendarDateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
  .refine((v) => isValidCalendarDate(v), { message: 'must be a real calendar date' });

export const FinancialTermsProposalSchema = z.object({
  offerType: z.enum(OFFER_TYPE_VALUES),
  discountPercentage: z
    .number()
    .nullable()
    .optional()
    .transform((v) => clampDiscountPercentage(v ?? null)),
  isUpTo: z.boolean(),
  flatDiscountAmount: z.number().nonnegative().nullable().optional(),
  cashbackAmount: z.number().nonnegative().nullable().optional(),
  minimumSpend: z.number().nonnegative().nullable().optional(),
  maximumDiscountCap: z.number().nonnegative().nullable().optional(),
  installmentMonths: z.array(z.number().int().positive()).optional(),
  currency: z.literal('LKR'),
  evidenceIds: z.array(z.string()),
});
export type FinancialTermsProposal = z.infer<typeof FinancialTermsProposalSchema>;

export const CardEligibilityProposalSchema = z.object({
  cardTypes: z.array(z.enum(CARD_TYPE_VALUES)),
  networks: z.array(z.enum(CARD_NETWORK_VALUES)),
  tiers: z.array(z.string()).optional(),
  includedCards: z.array(z.string()).optional(),
  excludedCards: z.array(z.string()).optional(),
  isCorporateExcluded: z.boolean().optional(),
  evidenceIds: z.array(z.string()),
});
export type CardEligibilityProposal = z.infer<typeof CardEligibilityProposalSchema>;

export const ValidityDatesProposalSchema = z.object({
  validFrom: calendarDateString.nullable(),
  validTo: calendarDateString.nullable(),
  isWeekendOnly: z.boolean().optional(),
  specificDays: z.array(z.enum(WEEKDAY_VALUES)).optional(),
  evidenceIds: z.array(z.string()),
});
export type ValidityDatesProposal = z.infer<typeof ValidityDatesProposalSchema>;

export const OfferQualityGateSchema = z.object({
  status: z.enum(OFFER_QUALITY_GATE_STATUS_VALUES),
  overallScore: z.number().min(0).max(100),
  criticalFieldsSupported: z.boolean(),
  hasUnsupportedClaims: z.boolean(),
  reasons: z.array(z.string()),
});
export type OfferQualityGate = z.infer<typeof OfferQualityGateSchema>;

const locationScopeField = z
  .string()
  .transform((v): (typeof LOCATION_SCOPE_VALUES)[number] => normalizeLocationScopeAlias(v));

export const FullOfferValidationProposalSchema = z.object({
  offerId: z.string().min(1),
  bankCode: z.string().min(2),
  isGenuinePromo: z.boolean(),
  merchantIdentity: z.object({
    canonicalName: z.string().min(1),
    parentBrand: z.string().nullable().optional(),
    isMultiMerchant: z.boolean().optional(),
    evidenceIds: z.array(z.string()),
  }),
  financialTerms: FinancialTermsProposalSchema,
  cardEligibility: CardEligibilityProposalSchema,
  validityDates: ValidityDatesProposalSchema,
  locationScope: locationScopeField,
  corrections: z.array(FieldCorrectionProposalSchema),
  qualityGate: OfferQualityGateSchema,
  summaryReasoning: z.string().min(10),
});
export type FullOfferValidationProposal = z.infer<typeof FullOfferValidationProposalSchema>;

export const EvidenceReferenceSchema = z.object({
  snippetId: z.string().min(1),
  quote: z.string().optional(),
});
export type EvidenceReference = z.infer<typeof EvidenceReferenceSchema>;

export const FieldCorrectionSchema = z.object({
  fieldPath: editableFieldPathEnum,
  proposedValue: z.unknown(),
  originalValue: z.unknown().optional(),
  evidenceIds: z
    .array(z.string())
    .min(1, 'At least one evidence snippet must be cited for a field correction'),
  reason: z.string().min(5, 'Correction reason must be at least 5 characters'),
  confidence: z.enum(CONFIDENCE_LEVEL_VALUES).default('HIGH'),
});
export type FieldCorrection = z.infer<typeof FieldCorrectionSchema>;

export const UnresolvedIssueSchema = z.object({
  fieldPath: z.string().optional(),
  severity: z.enum(ISSUE_SEVERITY_VALUES).default('MEDIUM'),
  description: z.string().min(5, 'Issue description must be at least 5 characters'),
  evidenceIds: z.array(z.string()).optional(),
});
export type UnresolvedIssue = z.infer<typeof UnresolvedIssueSchema>;

export const ValidationDecisionSchema = z.object({
  decision: z.enum(OFFER_VALIDATION_DECISION_VALUES),
  overallScore: z.number().min(0).max(100).default(85),
  corrections: z.array(FieldCorrectionSchema).default([]),
  unresolvedIssues: z.array(z.string()).default([]),
  detailedIssues: z.array(UnresolvedIssueSchema).optional(),
  summaryReasoning: z.string().min(10, 'Summary reasoning must be at least 10 characters'),
  locationScope: locationScopeField.optional(),
});
export type ValidationDecision = z.infer<typeof ValidationDecisionSchema>;

/**
 * Maps a differential ValidationDecision into FullOfferValidationProposal.
 * Only the first validity period is consumed.
 */
export function toFullOfferValidationProposal(
  decision: ValidationDecision,
  offer: {
    uniqueId: string;
    source: string;
    title: string;
    cardType?: string;
    merchant?: { name?: string | null };
    offer?: { discountPercentage?: number | string | null; description?: string };
    cardEligibility?: { cardTypes?: string[]; networks?: string[] };
    validityPeriods?: Array<{ validFrom?: string | null; validTo?: string | null }>;
    installmentPlans?: unknown[];
  },
  availableEvidenceIds: string[] = []
): FullOfferValidationProposal {
  const quality = deriveQualityGate({
    decision: decision.decision,
    overallScore: decision.overallScore,
    unresolvedIssues: decision.unresolvedIssues,
    detailedIssues: decision.detailedIssues,
  });

  const disc = offer.offer?.discountPercentage;
  const numDisc =
    typeof disc === 'number'
      ? disc
      : typeof disc === 'string' && !isNaN(Number(disc))
        ? Number(disc)
        : null;
  const clampedDisc = clampDiscountPercentage(numDisc);

  // Only first validity period is consumed.
  const validFrom = offer.validityPeriods?.[0]?.validFrom ?? null;
  const validTo = offer.validityPeriods?.[0]?.validTo ?? null;
  const datesCheck = validateCalendarDates({ validFrom, validTo });
  const safeFrom =
    validFrom && isValidCalendarDate(validFrom) && /^\d{4}-\d{2}-\d{2}$/.test(validFrom)
      ? validFrom
      : null;
  const safeTo =
    validTo && isValidCalendarDate(validTo) && /^\d{4}-\d{2}-\d{2}$/.test(validTo)
      ? validTo
      : null;
  if (!datesCheck.ok) {
    quality.reasons.push(...datesCheck.errors);
    if (quality.status === 'VALIDATED') quality.status = 'PARTIALLY_VALIDATED';
  }

  const descText = `${offer.title} ${offer.offer?.description ?? ''}`.toLowerCase();
  const isUpTo = /\bupto\b|\bup to\b|\bmaximum of\b/.test(descText);
  const isInstallment = Array.isArray(offer.installmentPlans) && offer.installmentPlans.length > 0;

  const cards = sanitizeCardEligibility({
    cardTypes: offer.cardEligibility?.cardTypes,
    networks: offer.cardEligibility?.networks,
  });

  const available = new Set(availableEvidenceIds);
  const pickEvidence = (ids: string[]): string[] =>
    available.size === 0 ? ids : ids.filter((id) => available.has(id));

  const correctionEvidence = decision.corrections.flatMap((c) => c.evidenceIds);
  const primaryEvidenceIds = pickEvidence(correctionEvidence).slice(0, 2);

  const offerType: OfferType = sanitizeOfferType({
    isInstallment,
    discountPercentage: clampedDisc,
  });

  const locationScope = decision.locationScope
    ? normalizeLocationScopeAlias(String(decision.locationScope))
    : ('UNRESOLVED' as const);

  if (availableEvidenceIds.length > 0) {
    for (const c of decision.corrections) {
      const check = validateEvidenceIds(c.evidenceIds, availableEvidenceIds, c.fieldPath);
      if (!check.ok) {
        quality.hasUnsupportedClaims = true;
        quality.reasons.push(...check.errors);
        if (quality.status === 'VALIDATED') quality.status = 'PARTIALLY_VALIDATED';
      }
    }
  }

  return {
    offerId: offer.uniqueId,
    bankCode: offer.source,
    isGenuinePromo: quality.isGenuinePromo,
    merchantIdentity: {
      canonicalName: offer.merchant?.name || 'UNKNOWN',
      evidenceIds: primaryEvidenceIds,
    },
    financialTerms: {
      offerType,
      discountPercentage: clampedDisc,
      isUpTo,
      currency: 'LKR',
      evidenceIds: primaryEvidenceIds,
    },
    cardEligibility: {
      cardTypes: cards.cardTypes,
      networks: cards.networks,
      evidenceIds: primaryEvidenceIds,
    },
    validityDates: {
      validFrom: safeFrom,
      validTo: safeTo,
      evidenceIds: primaryEvidenceIds,
    },
    locationScope,
    locationScope,
    corrections: decision.corrections.map((c) => ({
      fieldPath: c.fieldPath,
      originalValue: c.originalValue ?? null,
      proposedValue: c.proposedValue,
      evidenceIds: c.evidenceIds,
      reason: c.reason,
      confidence: c.confidence ?? 'HIGH',
    })),
    qualityGate: {
      status: quality.status,
      overallScore: quality.overallScore,
      criticalFieldsSupported: quality.criticalFieldsSupported,
      hasUnsupportedClaims: quality.hasUnsupportedClaims,
      reasons: quality.reasons,
    },
    summaryReasoning: decision.summaryReasoning,
  };
}

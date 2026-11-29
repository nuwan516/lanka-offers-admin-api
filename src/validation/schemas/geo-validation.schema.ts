import { z } from 'zod';
import {
  ADDRESS_QUALITY_VALUES,
  GEO_VALIDATION_DECISION_VALUES,
  LOCATION_SCOPE_VALUES,
  LocationScope,
  type GeoValidationDecision,
  normalizeLocationScopeAlias,
} from '@/domain/enums';
import {
  rejectProhibitedGeoFields,
  validateGeoProposalConsistency,
} from '@/domain/consistency';

export const GeoValidationDecisionEnum = z.enum(GEO_VALIDATION_DECISION_VALUES);
export type { GeoValidationDecision };

export const LocationScopeEnum = z.enum(LOCATION_SCOPE_VALUES);

export const AddressQualityEnum = z.enum(ADDRESS_QUALITY_VALUES);

export const ProposedAddressItemSchema = z.object({
  address: z.string().trim().min(1, 'Address cannot be empty'),
  evidenceIds: z.array(z.string().min(1)).min(1, 'Must cite at least one evidenceId'),
  reason: z.string().trim().default(''),
});
export type ProposedAddressItem = z.infer<typeof ProposedAddressItemSchema>;

export const GeoValidationProposalSchema = z
  .object({
    decision: GeoValidationDecisionEnum,
    locationScope: z
      .string()
      .transform((v): (typeof LOCATION_SCOPE_VALUES)[number] => normalizeLocationScopeAlias(v)),
    addressQuality: AddressQualityEnum,
    merchantName: z.string().trim().optional(),
    proposedAddresses: z.array(ProposedAddressItemSchema).default([]),
    removedCandidates: z.array(z.string()).default([]),
    uncertainties: z.array(z.string()).default([]),
    needsGeocoding: z.boolean().default(false),
    needsHumanReview: z.boolean().default(false),
    reasoning: z.string().trim().optional(),
  })
  .strict();

export type GeoValidationProposal = z.infer<typeof GeoValidationProposalSchema>;

export interface SchemaValidationResult {
  valid: boolean;
  errors: string[];
  sanitizedProposal: GeoValidationProposal | null;
}

export function validateGeoValidationProposal(
  raw: unknown,
  availableEvidenceIds: string[]
): SchemaValidationResult {
  const errors: string[] = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['LLM output is not an object'], sanitizedProposal: null };
  }

  const rawObj = raw as Record<string, unknown>;

  // CRITICAL guards for clear messages even though .strict() also rejects extras.
  const prohibited = rejectProhibitedGeoFields(rawObj);
  errors.push(...prohibited.errors);

  const parseResult = GeoValidationProposalSchema.safeParse(raw);
  if (!parseResult.success) {
    for (const issue of parseResult.error.issues) {
      errors.push(`${issue.path.join('.') || 'root'}: ${issue.message}`);
    }
    return { valid: false, errors, sanitizedProposal: null };
  }

  const proposal = parseResult.data;
  const consistency = validateGeoProposalConsistency({
    decision: proposal.decision,
    locationScope: proposal.locationScope,
    addressQuality: proposal.addressQuality,
    proposedAddresses: proposal.proposedAddresses,
    needsGeocoding: proposal.needsGeocoding,
    needsHumanReview: proposal.needsHumanReview,
    availableEvidenceIds,
  });
  errors.push(...consistency.errors);

  if (errors.length > 0) {
    return { valid: false, errors, sanitizedProposal: null };
  }

  return { valid: true, errors: [], sanitizedProposal: proposal };
}

export { LocationScope };

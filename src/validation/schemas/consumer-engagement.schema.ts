import { z } from 'zod';
import {
  BANNER_PLACEMENTS,
  DEFAULT_SUBMIT_OFFER_THRESHOLD,
  SUBMIT_OFFER_THRESHOLD_METRICS,
} from '@/domain/consumer-engagement';

/** Empty string → null; omitted → undefined (so PATCH can leave columns alone). */
const optionalTrimmed = z
  .union([z.string().trim(), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

/** Absolute or pipeline-relative URL; empty → null. Not restricted to https. */
const optionalImageOrCtaUrl = z
  .union([z.string().trim().max(2000), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

export const CreateBannerSchema = z.object({
  title: z.string().trim().min(1).max(200),
  subtitle: optionalTrimmed,
  imageUrl: optionalImageOrCtaUrl,
  ctaText: optionalTrimmed,
  ctaUrl: optionalImageOrCtaUrl,
  placement: z.enum(BANNER_PLACEMENTS),
  activeFrom: z.string().datetime().nullable().optional(),
  activeTo: z.string().datetime().nullable().optional(),
  priority: z.number().int().min(0).max(10_000).optional().default(100),
  isActive: z.boolean().optional().default(false),
  targetAudience: optionalTrimmed,
});

export type CreateBannerInput = z.infer<typeof CreateBannerSchema>;

/**
 * Explicit optional fields — avoid CreateBannerSchema.partial() inheriting .default()
 * values on empty PATCH. Empty string → null via preprocess so omitted keys stay optional.
 */
const patchNullableString = z.preprocess(
  (v) => (v === '' ? null : v),
  z.union([z.string().trim(), z.null()]).optional()
);

const patchNullableUrl = z.preprocess(
  (v) => (v === '' ? null : v),
  z.union([z.string().trim().max(2000), z.null()]).optional()
);

export const UpdateBannerSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  subtitle: patchNullableString,
  imageUrl: patchNullableUrl,
  ctaText: patchNullableString,
  ctaUrl: patchNullableUrl,
  placement: z.enum(BANNER_PLACEMENTS).optional(),
  activeFrom: z.string().datetime().nullable().optional(),
  activeTo: z.string().datetime().nullable().optional(),
  priority: z.number().int().min(0).max(10_000).optional(),
  isActive: z.boolean().optional(),
  targetAudience: patchNullableString,
});

export type UpdateBannerInput = z.infer<typeof UpdateBannerSchema>;

export const UpdateSubmitOfferPromptSchema = z.object({
  enabled: z.boolean().optional(),
  threshold: z.number().int().min(0).optional(),
  thresholdMetric: z.enum(SUBMIT_OFFER_THRESHOLD_METRICS).optional(),
  manualTractionScore: z.number().int().min(0).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().trim().min(1).max(2000).optional(),
  ctaText: z.string().trim().min(1).max(100).optional(),
  ctaUrl: z.string().trim().max(2000).optional(),
  cooldownDays: z.number().int().min(0).nullable().optional(),
});

export type UpdateSubmitOfferPromptInput = z.infer<typeof UpdateSubmitOfferPromptSchema>;

export const DEFAULT_SUBMIT_OFFER_PROMPT_SEED = {
  enabled: false,
  threshold: DEFAULT_SUBMIT_OFFER_THRESHOLD,
  thresholdMetric: 'published_offer_count' as const,
  manualTractionScore: 0,
  title: 'Promote your offer with us',
  body: 'Reach shoppers looking for deals across Sri Lanka. Tell us about your promotion and we will help you get listed.',
  ctaText: 'Submit your offer',
  ctaUrl: '',
  cooldownDays: null as number | null,
};
